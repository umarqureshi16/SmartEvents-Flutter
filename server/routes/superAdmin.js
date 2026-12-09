const express = require('express');
const router = express.Router();
const SuperAdminController = require('../controllers/superAdminController');
const { verifyToken, verifySuperAdmin } = require('../middleware/authMiddleware');
const { validate, createAccountSchema } = require('../utils/validation');

// Every Super Admin route requires authentication AND superadmin clearance.
router.use(verifyToken);
router.use(verifySuperAdmin);

// Analytics & insights
router.get('/stats', SuperAdminController.getPlatformStats);
router.get('/revenue-series', SuperAdminController.getRevenueSeries);

// Audit trail
router.get('/logs', SuperAdminController.getAuditLogs);

// Fraud & security
router.get('/fraud-risks', SuperAdminController.getFraudRisks);
router.post('/user-governance', SuperAdminController.restrictUser);

// Oversight
router.get('/providers', SuperAdminController.getProviders);
router.get('/disputes', SuperAdminController.getDisputes);

// Platform settings: the code that unlocks admin/superadmin signup
router.get('/signup-code', SuperAdminController.getSignupCodeStatus);
router.put('/signup-code', SuperAdminController.changeSignupCode);

// Super Admin sign-in code, and accounts created from the console.
router.get('/login-code', SuperAdminController.getLoginCodeStatus);
router.put('/login-code', SuperAdminController.changeLoginCode);
router.post('/users', validate(createAccountSchema), SuperAdminController.createAccount);
router.put('/users/:id/password', SuperAdminController.setUserPassword);

module.exports = router;
