const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const { ACCESS_COOKIE } = require('../utils/authCookies');
const { isTrustedRequest } = require('../utils/csrf');
const sessionRevocation = require('../services/sessionRevocation');

// Validated at boot by config/env.js, which refuses to start without it.
const JWT_SECRET = env.JWT_SECRET;

const verifyToken = (req, res, next) => {
    const authHeader = req.headers.authorization;
    let token = authHeader?.split(' ')[1];
    let viaCookie = false;

    // The browser app authenticates with an httpOnly cookie instead of a header.
    if (!token && req.cookies?.[ACCESS_COOKIE]) {
        token = req.cookies[ACCESS_COOKIE];
        viaCookie = true;
    }

    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'Authentication required',
            code: 'NO_TOKEN'
        });
    }

    // Ambient credentials (cookies) need CSRF protection; header tokens do not.
    if (viaCookie && !isTrustedRequest(req)) {
        return res.status(403).json({ success: false, message: 'Request blocked: untrusted origin.', code: 'CSRF_BLOCKED' });
    }

    jwt.verify(token, JWT_SECRET, async (err, decoded) => {
        if (err) {
            // 401 means "your credential is stale — go refresh it".
            // 403 is reserved for "your credential is valid but you lack
            // permission", which is what authorize() below returns.
            // The client's Axios interceptor only retries on 401, so an
            // expired token must not come back as 403 or refresh never fires.
            const expired = err.name === 'TokenExpiredError';
            return res.status(401).json({
                success: false,
                message: expired ? 'Session expired' : 'Invalid token',
                code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID'
            });
        }

        // Refresh and socket tokens must never authorise an API call.
        if (decoded.typ === 'refresh' || decoded.typ === 'socket') {
            return res.status(401).json({ success: false, message: 'Invalid token', code: 'TOKEN_INVALID' });
        }

        try {
            // Trust the database, not the token: a banned or demoted user
            // must lose access immediately rather than when the JWT expires.
            const [account, revoked] = await Promise.all([
                User.findById(decoded.id).select('role status').lean(),
                sessionRevocation.isRevoked(decoded.sid),
            ]);
            // A session that was signed out stays out, even with a copied token.
            if (revoked) {
                return res.status(401).json({ success: false, message: 'This session has ended. Please sign in again.', code: 'TOKEN_REVOKED' });
            }
            if (!account) {
                return res.status(401).json({ success: false, message: 'Account no longer exists', code: 'TOKEN_INVALID' });
            }
            if (account.status === 'banned') {
                return res.status(403).json({ success: false, message: 'This account has been suspended.', code: 'ACCOUNT_BANNED' });
            }

            // Normalise both id shapes — some controllers read req.user._id and
            // some read req.user.id, and the JWT payload only carries `id`.
            req.user = { ...decoded, role: account.role, status: account.status, _id: decoded.id };
            next();
        } catch (e) {
            next(e);
        }
    });
};

const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, message: 'Authentication required' });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: `Access denied. Requires one of: ${roles.join(', ')}`,
                code: 'INSUFFICIENT_ROLE'
            });
        }
        next();
    };
};

const verifySuperAdmin = (req, res, next) => {
    if (req.user?.role !== 'superadmin') {
        return res.status(403).json({
            success: false,
            message: 'SuperAdmin clearance required.',
            code: 'INSUFFICIENT_ROLE'
        });
    }
    next();
};

module.exports = { verifyToken, verifySuperAdmin, authorize, JWT_SECRET };
