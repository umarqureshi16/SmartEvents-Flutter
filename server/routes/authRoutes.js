const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { validate, signupSchema, loginSchema, superAdminSignInSchema, forgotPasswordSchema, resetPasswordSchema,
        verifyEmailSchema, resendVerificationSchema, googleAuthSchema,
        updateProfileSchema, changePasswordSchema, contactSchema } = require('../utils/validation');

const { verifyToken: auth } = require('../middleware/authMiddleware');

// Sign-in needs the role being signed in as. App builds from before that
// change send no role; tell their users to update instead of asking for a
// role their screen has no way to choose. (The app marks its requests with
// X-Client; the website shows the role choice itself.)
const APP_UPDATE = 'This version of the SmartEvents app is out of date. Please update it to the latest version to sign in.';
const requireCurrentApp = (req, res, next) => {
    if (req.get('X-Client') === 'smartevents-flutter' && !req.body?.role) {
        return res.status(426).json({ success: false, message: APP_UPDATE, code: 'APP_UPDATE_REQUIRED' });
    }
    next();
};

router.post('/register', validate(signupSchema), authController.signup);
router.post('/login', requireCurrentApp, validate(loginSchema), authController.login);
router.post('/super-admin', validate(superAdminSignInSchema), authController.superAdminSignIn);
router.post('/verify-email', validate(verifyEmailSchema), authController.verifyEmail);
router.post('/resend-verification', validate(resendVerificationSchema), authController.resendVerification);
router.post('/google', requireCurrentApp, validate(googleAuthSchema), authController.googleLogin);
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);
router.get('/me', auth, authController.me);
router.get('/socket-token', auth, authController.socketToken);
router.post('/push-token', auth, authController.addPushToken);
router.delete('/push-token', auth, authController.removePushToken);
router.post('/forgot-password', validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', validate(resetPasswordSchema), authController.resetPassword);

router.put('/profile', auth, validate(updateProfileSchema), authController.updateProfile);
router.get('/password', auth, authController.passwordStatus);
router.put('/password', auth, validate(changePasswordSchema), authController.changePassword);
router.post('/contact', validate(contactSchema), authController.submitContact);

router.get('/favorites', auth, authController.getFavorites);
router.post('/favorites', auth, authController.addFavorite);
router.delete('/favorites/:vendorId', auth, authController.removeFavorite);

module.exports = router;
