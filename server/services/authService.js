const User = require('../models/User');
const VendorProfile = require('../models/VendorProfile');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const env = require('../config/env');

const { JWT_SECRET } = require('../middleware/authMiddleware');
const sessionRevocation = require('./sessionRevocation');
const { BadRequestError, UnauthorizedError, ForbiddenError, NotFoundError, ConflictError } = require('../utils/AppError');
const { sendVerificationEmail } = require('./mailService');
const adminCodeService = require('./adminCodeService');
const superAdminAccess = require('./superAdminAccess');
const { passwordProblems } = require('../utils/passwordPolicy');
const { AppError } = require('../utils/AppError');

const ELEVATED = (r) => r === 'admin' || r === 'superadmin';
// Sign-in with a role that is not the account's own (email or Google).
const ROLE_MISMATCH = 'This account is not authorized for the selected role.';
const SIGN_IN_ROLES = ['customer', 'provider', 'admin'];

const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID);

class AuthService {
    async signup(userData) {
        // Admin accounts are created by the Super Admin from the console, and the
        // Super Admin signs in with its access code; nobody can sign up as either.
        if (ELEVATED(userData.role)) {
            throw new ForbiddenError('Admin accounts are created by the Super Admin.');
        }
        return this.createUser(userData);
    }

    /** Used by the Super Admin console: the account is ready to use at once. */
    async createAccountByAdmin({ name, email, password, role, category }) {
        if (!['customer', 'provider', 'admin'].includes(role)) {
            throw new BadRequestError('Role must be customer, provider or admin.');
        }
        return this.createUser({ name, email, password, role, category }, { verified: true });
    }

    async createUser(userData, { verified = false } = {}) {
        const { name, email, password, role, category } = userData;

        const normalizedEmail = email.toLowerCase().trim();
        const existingUser = await User.findOne({ email: normalizedEmail });
        if (existingUser) throw new ConflictError('An account with this email already exists.');

        const hashedPassword = await bcrypt.hash(password, 10);
        const verificationToken = crypto.randomBytes(32).toString('hex');
        const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

        // Admin-level accounts already proved authorisation with the signup
        // code, and deployments without SMTP can turn verification off
        // (EMAIL_VERIFICATION_REQUIRED=false). Otherwise nobody could ever
        // verify an email that is never delivered, and so never sign in.
        const autoVerify = verified || !env.emailVerificationRequired || ELEVATED(role);

        const user = new User({
            name,
            email: normalizedEmail,
            password: hashedPassword,
            role,
            isEmailVerified: autoVerify,
            ...(autoVerify ? {} : { emailVerificationToken: verificationToken, emailVerificationExpires: verificationExpires })
        });

        await user.save();

        // Vendors pick a service category at signup (FR-01). Seed a starter
        // profile so it is kept; they complete the details from their dashboard.
        if (role === 'provider') {
            try {
                await VendorProfile.create({
                    userId: user._id,
                    businessName: name,
                    category: category || 'catering',
                    location: 'Not specified yet'
                });
            } catch (err) {
                console.error('Could not create starter vendor profile:', err.message);
            }
        }

        if (autoVerify) return user;

        // Dispatch verification email asynchronously
        try {
            await sendVerificationEmail(normalizedEmail, name, verificationToken);
        } catch (err) {
            console.error('Failed to send verification email during signup:', err.message);
        }

        if (!env.isProduction) {
            console.log(`[DEV] Verification link for ${normalizedEmail}: ${env.CLIENT_URL}/verify-email?token=${verificationToken}`);
        }

        return user;
    }

    /** Once code sign-in is set up, the Super Admin uses the code only. */
    async refuseSuperAdminPassword(user) {
        if (user.role === 'superadmin' && (await superAdminAccess.isConfigured())) {
            throw new AppError('The Super Admin signs in with the access code.', 403, 'SUPERADMIN_USE_CODE');
        }
    }

    async superAdminSignIn(code, ipAddress) {
        const user = await superAdminAccess.signIn(code, ipAddress);
        return this.session(user);
    }

    session(user) {
        return {
            ...this.tokens(user),
            user: { id: user._id, name: user.name, email: user.email, role: user.role, isEmailVerified: user.isEmailVerified, locale: user.locale },
        };
    }

    // Access and refresh tokens share a secret, so each carries a `typ` claim.
    // Without it a long-lived refresh token is accepted as an access token,
    // which makes the short access-token lifetime meaningless.
    generateToken(payload, expiresIn = '1d') {
        return jwt.sign({ ...payload, typ: 'access' }, JWT_SECRET, { expiresIn });
    }

    // Short-lived credential for the Socket.IO handshake. The socket server is on
    // a different origin from the page, so it cannot see the httpOnly cookie.
    generateSocketToken(payload) {
        return jwt.sign({ ...payload, typ: 'socket' }, JWT_SECRET, { expiresIn: '2m' });
    }

    // A new signed-in session: its access and refresh tokens share a session id,
    // so signing out can end exactly this session (see sessionRevocation.js).
    tokens(user) {
        const base = { id: user._id, role: user.role, sid: crypto.randomUUID() };
        return { token: this.generateToken(base), refreshToken: this.generateRefreshToken(base) };
    }

    generateRefreshToken(payload) {
        return jwt.sign({ ...payload, typ: 'refresh' }, JWT_SECRET, { expiresIn: '7d' });
    }

    async login(email, password, adminCode, role) {
        const normalizedEmail = email.toLowerCase().trim();
        const user = await User.findOne({ email: normalizedEmail }).select('+password');

        // Identical message and comparable timing for both failure modes, so
        // an attacker cannot use this endpoint to discover which emails are
        // registered on the platform.
        if (!user) {
            await bcrypt.compare(password, '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu');
            throw new UnauthorizedError('Invalid email or password.');
        }

        // Accounts made with Google have no password until the Super Admin (or
        // the person, from Settings) sets one. Same answer as a wrong password,
        // so this never reveals how an email signed up.
        const isMatch = user.password
            ? await bcrypt.compare(password, user.password)
            : (await bcrypt.compare(password, '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu'), false);
        if (!isMatch) throw new UnauthorizedError('Invalid email or password.');

        if (user.status === 'banned') {
            throw new ForbiddenError('This account has been suspended. Please contact support.');
        }

        if (!user.isEmailVerified) {
            throw new ForbiddenError('Please verify your email address before logging in. Check your inbox for the verification link.');
        }

        // Checked only after the password matched, so this never reveals which
        // email belongs to the Super Admin.
        await this.refuseSuperAdminPassword(user);

        // The role chosen on the sign-in form must be the account's own role.
        // Checked only after the password matched, so it reveals nothing about
        // accounts the caller cannot sign in to.
        if (role !== user.role) throw new ForbiddenError(ROLE_MISMATCH);

        if (user.role === 'admin' || user.role === 'superadmin') {
            await adminCodeService.verifyForSignIn(adminCode);
        }

        const { token, refreshToken } = this.tokens(user);

        return {
            token,
            refreshToken,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isEmailVerified: user.isEmailVerified,
                locale: user.locale
            }
        };
    }

    async verifyEmail(token) {
        if (!token) throw new BadRequestError('Verification token is required.');

        const user = await User.findOne({
            emailVerificationToken: token,
            emailVerificationExpires: { $gt: new Date() }
        });

        if (!user) {
            throw new BadRequestError('Verification link is invalid or has expired.');
        }

        user.isEmailVerified = true;
        user.emailVerificationToken = undefined;
        user.emailVerificationExpires = undefined;
        await user.save();

        // Automatic authentication upon successful verification
        const { token: authToken, refreshToken } = this.tokens(user);

        return {
            token: authToken,
            refreshToken,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isEmailVerified: true,
                locale: user.locale
            }
        };
    }

    async resendVerification(email) {
        const normalizedEmail = email.toLowerCase().trim();
        const genericMessage = 'If an unverified account exists for that email, a verification link has been sent.';

        const user = await User.findOne({ email: normalizedEmail });
        if (!user || user.isEmailVerified) {
            return { message: genericMessage };
        }

        const verificationToken = crypto.randomBytes(32).toString('hex');
        user.emailVerificationToken = verificationToken;
        user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await user.save();

        try {
            await sendVerificationEmail(normalizedEmail, user.name, verificationToken);
        } catch (err) {
            console.error('Failed to resend verification email:', err.message);
        }

        if (!env.isProduction) {
            console.log(`[DEV] Resent verification link for ${normalizedEmail}: ${env.CLIENT_URL}/verify-email?token=${verificationToken}`);
        }

        return { message: genericMessage };
    }

    /**
     * Who the person is, from Google. Two ways in: the ID token from the
     * "Sign in with Google" button, or an access token from Google's account
     * chooser (used to pick a different Google account). The access token is
     * checked with Google, and must have been issued to this app.
     */
    async googleIdentity({ credential, accessToken }) {
        if (credential) {
            let ticket;
            try {
                ticket = await googleClient.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
            } catch (err) {
                console.error('Google token verification error:', err.message);
                throw new UnauthorizedError('Google authentication failed. Invalid token.');
            }
            const p = ticket.getPayload();
            if (!p || !p.email) throw new BadRequestError('Google authentication failed: Email address not provided.');
            return { googleId: p.sub, email: p.email, name: p.name };
        }
        let info;
        try {
            const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`, { signal: AbortSignal.timeout(10000) });
            info = res.ok ? await res.json() : null;
        } catch (err) {
            console.error('Google access token check failed:', err.message);
        }
        if (!info || (info.aud !== env.GOOGLE_CLIENT_ID && info.azp !== env.GOOGLE_CLIENT_ID)) {
            throw new UnauthorizedError('Google authentication failed. Invalid token.');
        }
        if (!info.email || String(info.email_verified) !== 'true') {
            throw new BadRequestError('Google authentication failed: Email address not provided.');
        }
        let name;
        try {
            const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) });
            if (res.ok) name = (await res.json()).name;
        } catch { /* the name is optional */ }
        return { googleId: info.sub, email: info.email, name };
    }

    async googleAuth(credential, role, adminCode, category, accessToken) {
        if (!env.GOOGLE_CLIENT_ID) {
            throw new BadRequestError('Google Authentication is not configured on this server.');
        }

        if (!SIGN_IN_ROLES.includes(role)) throw new BadRequestError('Choose the role you are signing in as.');
        const { googleId, email, name } = await this.googleIdentity({ credential, accessToken });
        const normalizedEmail = email.toLowerCase().trim();

        let user = await User.findOne({
            $or: [{ googleId }, { email: normalizedEmail }]
        });

        if (user) {
            await this.refuseSuperAdminPassword(user);
            // Admin-level accounts need the access code with Google too.
            if (user.role === 'admin' || user.role === 'superadmin') {
                await adminCodeService.verifyForSignIn(adminCode);
            }
            // One account has one role: signing in as another role is refused,
            // before anything about the account changes.
            if (role !== user.role) throw new ForbiddenError(ROLE_MISMATCH);
            if (!user.googleId) user.googleId = googleId;
            user.isEmailVerified = true; // Email verified by Google
            await user.save();
        } else {
            if (ELEVATED(role)) throw new ForbiddenError('Admin accounts are created by the Super Admin.');
            const userRole = role === 'provider' ? 'provider' : 'customer';

            user = new User({
                name: name || 'Google User',
                email: normalizedEmail,
                googleId,
                role: userRole,
                isEmailVerified: true
            });
            await user.save();

            // Same starter vendor profile as email sign-up, so a new vendor can
            // add services straight away.
            if (userRole === 'provider') {
                try {
                    await VendorProfile.create({
                        userId: user._id,
                        businessName: user.name,
                        category: category || 'catering',
                        location: 'Not specified yet'
                    });
                } catch (err) {
                    console.error('Could not create starter vendor profile:', err.message);
                }
            }
        }

        if (user.status === 'banned') {
            throw new ForbiddenError('This account has been suspended. Please contact support.');
        }

        const { token, refreshToken } = this.tokens(user);

        return {
            token,
            refreshToken,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isEmailVerified: true,
                locale: user.locale
            },
        };
    }

    async refresh(refreshToken) {
        try {
            const decoded = jwt.verify(refreshToken, JWT_SECRET);
            if (decoded.typ !== 'refresh') throw new UnauthorizedError('Invalid refresh token.');
            if (await sessionRevocation.isRevoked(decoded.sid)) throw new UnauthorizedError('This session has ended. Please sign in again.');
            const user = await User.findById(decoded.id);
            if (!user) throw new UnauthorizedError('This account no longer exists.');
            if (user.status === 'banned') throw new ForbiddenError('This account has been suspended.');

            const newToken = this.generateToken({ id: user._id, role: user.role, ...(decoded.sid ? { sid: decoded.sid } : {}) });
            return { token: newToken };
        } catch (error) {
            if (error instanceof ForbiddenError) throw error;
            throw new UnauthorizedError('Invalid or expired refresh token.');
        }
    }

    async getUserProfile(userId) {
        const user = await User.findById(userId).select('-password');
        if (!user) throw new NotFoundError('User not found.');
        return user;
    }

    /** Updates the display name and email on the signed-in account. */
    async updateProfile(userId, { name, email }) {
        const user = await User.findById(userId);
        if (!user) throw new NotFoundError('User not found.');

        if (email && email !== user.email) {
            const taken = await User.findOne({ email, _id: { $ne: userId } });
            if (taken) throw new ConflictError('That email is already in use.');
            user.email = email;
        }
        if (name) user.name = name;

        await user.save();
        return User.findById(userId).select('-password');
    }

    /** Whether the account has a password yet (accounts made with Google start without one). */
    async passwordStatus(userId) {
        const user = await User.findById(userId).select('+password googleId');
        if (!user) throw new NotFoundError('User not found.');
        return { hasPassword: Boolean(user.password), google: Boolean(user.googleId) };
    }

    /**
     * Changes the password, requiring the current one as proof of identity.
     * An account made with Google has none yet: it sets its first password
     * here (the Google session already proves who it is), and from then on can
     * sign in with email and password as well as with Google.
     * Returns true when this was a first password.
     */
    async changePassword(userId, currentPassword, newPassword) {
        const user = await User.findById(userId).select('+password');
        if (!user) throw new NotFoundError('User not found.');

        const problems = passwordProblems(newPassword, { name: user.name, email: user.email });
        if (problems.length) throw new BadRequestError(problems.join('. ') + '.');

        if (!user.password) {
            user.password = await bcrypt.hash(String(newPassword), 10);
            await user.save();
            return { firstPassword: true };
        }
        if (!currentPassword) throw new BadRequestError('Your current password is required.');
        const matches = await bcrypt.compare(currentPassword, user.password);
        if (!matches) throw new UnauthorizedError('Your current password is incorrect.');

        user.password = await bcrypt.hash(newPassword, 10);
        await user.save();
        return { firstPassword: false };
    }

    /**
     * The Super Admin sets a new password for someone (they forgot it, or the
     * account was handed over). Passwords are stored only as bcrypt hashes, so
     * the old one can never be shown; it can only be replaced. The Super Admin
     * account itself signs in with the access code and is not changed here.
     */
    async setPasswordByAdmin(userId, newPassword) {
        const user = await User.findById(userId).select('+password');
        if (!user) throw new NotFoundError('User not found.');
        if (user.role === 'superadmin') {
            throw new BadRequestError('The Super Admin signs in with the access code; change that under Access code.');
        }
        const problems = passwordProblems(newPassword, { name: user.name, email: user.email });
        if (problems.length) throw new BadRequestError(problems.join('. ') + '.');
        user.password = await bcrypt.hash(String(newPassword), 10);
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        await user.save();
        return user;
    }

    async generateResetToken(email) {
        const user = await User.findOne({ email });
        if (!user) throw new NotFoundError('No account is registered with that email.');

        const resetToken = crypto.randomBytes(20).toString('hex');
        user.resetPasswordToken = resetToken;
        user.resetPasswordExpires = Date.now() + 15 * 60 * 1000;
        await user.save();

        return resetToken;
    }

    async resetPassword(token, newPassword) {
        const user = await User.findOne({
            resetPasswordToken: token,
            resetPasswordExpires: { $gt: Date.now() }
        });

        if (!user) throw new BadRequestError('Reset token is invalid or has expired.');

        const hashedPassword = await bcrypt.hash(newPassword, 10);
        user.password = hashedPassword;
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        return await user.save();
    }
}

module.exports = new AuthService();
