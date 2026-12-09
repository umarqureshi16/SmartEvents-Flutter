const crypto = require('crypto');
const bcrypt = require('bcrypt');
const env = require('../config/env');
const PlatformSetting = require('../models/PlatformSetting');
const AuditLog = require('../models/AuditLog');
const { AppError, BadRequestError, ForbiddenError } = require('../utils/AppError');

// The code that unlocks admin sign-up and admin sign-in.
// The codes in the hosting environment (ADMIN_SIGNUP_CODE, and the optional
// ADMIN_LOGIN_CODE) always work: they belong to whoever runs the server. A
// super admin can also set a code from the console; it is stored as a bcrypt
// hash and works alongside them.
const KEY = 'adminSignupCodeHash';
const MIN_LENGTH = 8;
const MAX_LENGTH = 100;

const sameString = (given, expected) => {
    const a = Buffer.from(String(given || ''));
    const b = Buffer.from(String(expected));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const envCodes = () => [env.ADMIN_SIGNUP_CODE, env.ADMIN_LOGIN_CODE].filter(Boolean);

async function verify(code) {
    const given = typeof code === 'string' ? code.trim() : '';
    if (given && envCodes().some((c) => sameString(given, c))) return;
    const stored = await PlatformSetting.findOne({ key: KEY }).lean();
    if (!stored && !envCodes().length) {
        throw new ForbiddenError('Admin signup is not enabled on this server.');
    }
    if (stored && given && (await bcrypt.compare(given, stored.value))) return;
    throw new ForbiddenError('Invalid admin signup code.');
}

// True when a code exists (console or environment).
async function isConfigured() {
    if (envCodes().length) return true;
    return Boolean(await PlatformSetting.exists({ key: KEY }));
}

/**
 * Admin-level accounts must present the code at every sign-in, not only at
 * sign-up. If no code is configured anywhere, sign-in is not blocked, so a
 * deployment can never lock its own administrators out.
 */
async function verifyForSignIn(code) {
    if (!(await isConfigured())) return;
    if (!code) {
        throw new AppError('Admin and Super Admin accounts need the admin access code to sign in.', 403, 'ADMIN_CODE_REQUIRED');
    }
    try {
        await verify(code);
    } catch {
        throw new AppError('The admin access code is incorrect.', 403, 'ADMIN_CODE_INVALID');
    }
}

// Where the active code comes from. The code itself is never returned.
async function status() {
    const stored = await PlatformSetting.findOne({ key: KEY }).populate('updatedBy', 'name email').lean();
    const inEnv = envCodes().length > 0;
    if (stored) {
        // The environment code keeps working next to the console one.
        return { enabled: true, source: 'console', alsoEnvironment: inEnv, updatedAt: stored.updatedAt, updatedBy: stored.updatedBy };
    }
    return { enabled: inEnv, source: inEnv ? 'environment' : 'none' };
}

async function change(code, actor, ipAddress) {
    const value = typeof code === 'string' ? code.trim() : '';
    if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) {
        throw new BadRequestError(`The signup code must be between ${MIN_LENGTH} and ${MAX_LENGTH} characters.`);
    }
    const hash = await bcrypt.hash(value, 10);
    await PlatformSetting.findOneAndUpdate(
        { key: KEY },
        { value: hash, updatedBy: actor },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    await AuditLog.create({
        action: 'ADMIN_SIGNUP_CODE_CHANGED',
        actor,
        targetType: 'system',
        severity: 'critical',
        ipAddress,
    });
    return status();
}

module.exports = { verify, verifyForSignIn, isConfigured, status, change, MIN_LENGTH };
