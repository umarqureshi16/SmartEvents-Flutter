const authService = require('../services/authService');
const env = require('../config/env');
const { asyncHandler } = require('../middleware/errors');
const { ACCESS_COOKIE, REFRESH_COOKIE, clearAuthCookies, sendSession } = require('../utils/authCookies');
const sessionRevocation = require('../services/sessionRevocation');
const { isTrustedRequest } = require('../utils/csrf');

exports.signup = asyncHandler(async (req, res, next) => {
    const user = await authService.signup(req.body);
    res.status(201).json({
        success: true,
        message: user.isEmailVerified
            ? 'Registration successful! You can sign in now.'
            : 'Registration successful! Please check your email to verify your account.',
        user: { id: user._id, name: user.name, email: user.email, isEmailVerified: user.isEmailVerified }
    });
});

exports.verifyEmail = asyncHandler(async (req, res, next) => {
    const token = req.body.token || req.query.token;
    const result = await authService.verifyEmail(token);
    sendSession(req, res, {
        message: 'Your email has been verified successfully. Welcome to Smartie!',
        ...result
    });
});

exports.resendVerification = asyncHandler(async (req, res, next) => {
    const { email } = req.body;
    const result = await authService.resendVerification(email);
    res.json({ success: true, ...result });
});

exports.googleLogin = asyncHandler(async (req, res, next) => {
    // Existing endpoint for front‑end ID token flow
    const { credential, accessToken, role, adminCode, category } = req.body;
    const result = await authService.googleAuth(credential, role, adminCode, category, accessToken);
    sendSession(req, res, result);
});


exports.login = asyncHandler(async (req, res, next) => {
    const { email, password, adminCode, role } = req.body;
    const result = await authService.login(email, password, adminCode, role);
    sendSession(req, res, result);
});

exports.superAdminSignIn = asyncHandler(async (req, res) => {
    const result = await authService.superAdminSignIn(req.body.code, req.ip);
    sendSession(req, res, result);
});

exports.forgotPassword = asyncHandler(async (req, res, next) => {
    const { email } = req.body;

    // Always answer the same way, whether or not the address is registered —
    // a differing response lets an attacker enumerate accounts.
    const genericResponse = {
        success: true,
        message: 'If an account exists for that email, a password reset link has been sent.'
    };

    let resetToken;
    try {
        resetToken = await authService.generateResetToken(email);
    } catch (err) {
        return res.json(genericResponse);
    }

    const resetLink = `${env.CLIENT_URL}/reset-password/${resetToken}`;

    try {
        const { sendEmail } = require('../services/mailService');
        await sendEmail(
            email,
            'Reset your SmartEvents password',
            `<h3>Password reset requested</h3>
             <p>Click the link below to choose a new password. It expires in 15 minutes.</p>
             <p><a href="${resetLink}">${resetLink}</a></p>
             <p>If you did not request this, you can safely ignore this email.</p>`
        );
    } catch (err) {
        console.error('Password reset email failed to send:', err.message);
    }

    // Development convenience only. The token must never leave the server in
    // the response body — anyone could then reset any account they can name.
    if (!env.isProduction) {
        console.log(`[DEV] Password reset link for ${email}: ${resetLink}`);
    }

    res.json(genericResponse);
});

exports.resetPassword = asyncHandler(async (req, res, next) => {
    const { token } = req.body;
    const password = req.body.password || req.body.newPassword;
    await authService.resetPassword(token, password);
    res.json({ success: true, message: 'Your password has been updated. You can now sign in.' });
});

exports.me = asyncHandler(async (req, res, next) => {
    const user = await authService.getUserProfile(req.user.id);
    res.json({ success: true, user });
});

exports.refresh = asyncHandler(async (req, res, next) => {
    const cookieToken = req.cookies?.[REFRESH_COOKIE];
    // A cookie-borne refresh is ambient authority, so it gets the same origin check.
    if (cookieToken && !req.body?.refreshToken && !isTrustedRequest(req)) {
        return res.status(403).json({ success: false, message: 'Request blocked: untrusted origin.', code: 'CSRF_BLOCKED' });
    }
    const result = await authService.refresh(req.body?.refreshToken || cookieToken);
    sendSession(req, res, result);
});

exports.logout = asyncHandler(async (req, res) => {
    // End this session on the server too: its tokens (from the cookie, the
    // Authorization header or the app's refresh token) stop working now, not
    // when they expire. Other devices keep their own sessions.
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../middleware/authMiddleware');
    const presented = [
        req.headers.authorization?.split(' ')[1],
        req.cookies?.[ACCESS_COOKIE],
        req.cookies?.[REFRESH_COOKIE],
        typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : null,
    ].filter(Boolean);
    for (const token of presented) {
        try {
            const { sid } = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
            await sessionRevocation.revoke(sid);
        } catch { /* not one of ours: nothing to end */ }
    }
    clearAuthCookies(res);
    res.json({ success: true, message: 'Identity terminated from active session.' });
});

/**
 * Contact form.
 *
 * The page previously ran a setTimeout and told the user "our team will get
 * back to you" without sending anything anywhere.
 */
exports.submitContact = asyncHandler(async (req, res, next) => {
    const { name, email, subject, message } = req.body;
    const { sendEmail } = require('../services/mailService');

    const destination = env.MAIL_FROM || 'support@smartevents.local';
    const escape = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    let delivered = false;
    try {
        await sendEmail(
            destination,
            `[Contact] ${escape(subject)}`,
            `<h3>New enquiry from the contact form</h3>
             <p><strong>From:</strong> ${escape(name)} &lt;${escape(email)}&gt;</p>
             <p><strong>Subject:</strong> ${escape(subject)}</p>
             <hr />
             <p>${escape(message).replace(/\n/g, '<br />')}</p>`
        );
        delivered = true;
    } catch (err) {
        // The enquiry is still logged so it is not lost if SMTP is unconfigured.
        console.error('Contact email failed to send:', err.message);
    }

    console.log(`[CONTACT] ${name} <${email}> — ${subject}: ${message.slice(0, 200)}`);

    res.json({
        success: true,
        message: delivered
            ? 'Thanks for getting in touch. We will reply to you by email.'
            : 'Thanks for getting in touch. Your message has been recorded.',
    });
});

exports.updateProfile = asyncHandler(async (req, res, next) => {
    const user = await authService.updateProfile(req.user.id, req.body);
    res.json({ success: true, user, message: 'Your profile has been updated.' });
});

exports.changePassword = asyncHandler(async (req, res, next) => {
    const { currentPassword, newPassword } = req.body;
    const { firstPassword } = await authService.changePassword(req.user.id, currentPassword, newPassword);
    res.json({
        success: true,
        message: firstPassword
            ? 'Your password is set. You can now sign in with your email and password, or with Google.'
            : 'Your password has been changed.',
    });
});

exports.passwordStatus = asyncHandler(async (req, res) => {
    res.json({ success: true, data: await authService.passwordStatus(req.user.id) });
});

exports.getFavorites = asyncHandler(async (req, res, next) => {
    const User = require('../models/User');
    const VendorProfile = require('../models/VendorProfile');
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    const profiles = await VendorProfile.find({ userId: { $in: user.favorites || [] } }).populate('userId', 'name email trustScore');
    res.json({ success: true, data: profiles });
});

exports.addFavorite = asyncHandler(async (req, res, next) => {
    const User = require('../models/User');
    const { vendorId } = req.body;
    if (!vendorId) return res.status(400).json({ success: false, message: 'vendorId is required' });
    const vendor = require('mongoose').Types.ObjectId.isValid(vendorId) && await User.findOne({ _id: vendorId, role: 'provider' }).select('_id').lean();
    if (!vendor) return res.status(404).json({ success: false, message: 'Vendor not found' });
    if (String(vendorId) === String(req.user.id)) return res.status(400).json({ success: false, message: 'You cannot follow yourself' });

    const user = await User.findByIdAndUpdate(
        req.user.id,
        { $addToSet: { favorites: vendorId } },
        { new: true }
    );
    res.json({ success: true, message: 'Added to wishlist', favorites: user.favorites });
});

exports.removeFavorite = asyncHandler(async (req, res, next) => {
    const User = require('../models/User');
    const { vendorId } = req.params;
    const user = await User.findByIdAndUpdate(
        req.user.id,
        { $pull: { favorites: vendorId } },
        { new: true }
    );
    res.json({ success: true, message: 'Removed from wishlist', favorites: user.favorites });
});

// The socket server lives on another origin and cannot read the httpOnly
// cookie, so the page asks for a short-lived token to present at the handshake.
// Mobile app: register / remove this device for push notifications.
exports.addPushToken = asyncHandler(async (req, res) => {
    const ok = await require('../services/pushService').registerToken(req.user.id, req.body?.token, req.body?.platform);
    if (!ok) return res.status(400).json({ success: false, message: 'A device token is required.' });
    res.json({ success: true, message: 'This device will receive notifications.' });
});

exports.removePushToken = asyncHandler(async (req, res) => {
    await require('../services/pushService').removeToken(req.user.id, req.body?.token);
    res.json({ success: true, message: 'This device will no longer receive notifications.' });
});

exports.socketToken = asyncHandler(async (req, res) => {
    const socketToken = authService.generateSocketToken({ id: req.user.id, role: req.user.role, ...(req.user.sid ? { sid: req.user.sid } : {}) });
    res.json({ success: true, socketToken });
});
