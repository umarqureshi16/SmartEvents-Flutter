const crypto = require('crypto');
const bcrypt = require('bcrypt');
const env = require('../config/env');
const User = require('../models/User');
const PlatformSetting = require('../models/PlatformSetting');
const AuditLog = require('../models/AuditLog');
const { AppError, BadRequestError, UnauthorizedError, ConflictError } = require('../utils/AppError');

// The Super Admin signs in with one access code: no email, no password.
// The code is stored as a bcrypt hash in the database once the Super Admin sets
// it from the console; until then the SUPERADMIN_LOGIN_CODE environment variable
// is used. While neither is set, code sign-in is off and the Super Admin signs
// in with email and password as before, so a deployment can never lock itself out.
const KEY = 'superAdminLoginCodeHash';
const MIN_LENGTH = 8;
const MAX_LENGTH = 100;

const sameString = (given, expected) => {
    const a = Buffer.from(String(given || ''));
    const b = Buffer.from(String(expected));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

async function isConfigured() {
    if (env.SUPERADMIN_LOGIN_CODE) return true;
    return Boolean(await PlatformSetting.exists({ key: KEY }));
}

async function matches(code) {
    if (typeof code !== 'string' || !code) return false;
    const stored = await PlatformSetting.findOne({ key: KEY }).lean();
    if (stored) return bcrypt.compare(code, stored.value);
    return Boolean(env.SUPERADMIN_LOGIN_CODE) && sameString(code, env.SUPERADMIN_LOGIN_CODE);
}

/** The account the code signs in to: the first Super Admin, created if there is none. */
async function superAdminAccount() {
    const existing = await User.findOne({ role: 'superadmin', status: { $ne: 'banned' } }).sort({ createdAt: 1 });
    if (existing) return existing;
    const email = (env.SUPERADMIN_EMAIL || 'superadmin@smartevents.app').toLowerCase();
    if (await User.exists({ email })) {
        throw new ConflictError('A non-admin account already uses the Super Admin email. Set SUPERADMIN_EMAIL to another address.');
    }
    // Random, never-shared password: this account is reached only with the code.
    const password = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    return User.create({ name: 'Super Admin', email, password, role: 'superadmin', isEmailVerified: true });
}

async function signIn(code, ipAddress) {
    if (!(await isConfigured())) {
        throw new AppError('Super Admin code sign-in is not set up yet. Sign in with email and password, then set the code in Super Admin → Access code.', 403, 'SUPERADMIN_CODE_NOT_SET');
    }
    const value = typeof code === 'string' ? code.trim() : '';
    if (!value) throw new BadRequestError('Enter the Super Admin access code.');
    if (!(await matches(value))) throw new UnauthorizedError('The Super Admin access code is incorrect.');

    const user = await superAdminAccount();
    await AuditLog.create({ action: 'SUPERADMIN_CODE_SIGNIN', actor: user._id, targetType: 'system', severity: 'warning', ipAddress });
    return user;
}

async function status() {
    const stored = await PlatformSetting.findOne({ key: KEY }).populate('updatedBy', 'name email').lean();
    if (stored) return { enabled: true, source: 'console', updatedAt: stored.updatedAt, updatedBy: stored.updatedBy };
    return { enabled: Boolean(env.SUPERADMIN_LOGIN_CODE), source: env.SUPERADMIN_LOGIN_CODE ? 'environment' : 'none' };
}

async function change(code, actor, ipAddress) {
    const value = typeof code === 'string' ? code.trim() : '';
    if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) {
        throw new BadRequestError(`The access code must be between ${MIN_LENGTH} and ${MAX_LENGTH} characters.`);
    }
    if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
        throw new BadRequestError('The access code must contain letters and numbers.');
    }
    const hash = await bcrypt.hash(value, 12);
    await PlatformSetting.findOneAndUpdate(
        { key: KEY },
        { value: hash, updatedBy: actor },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    await AuditLog.create({ action: 'SUPERADMIN_CODE_CHANGED', actor, targetType: 'system', severity: 'critical', ipAddress });
    return status();
}

module.exports = { isConfigured, signIn, status, change, MIN_LENGTH, MAX_LENGTH };
