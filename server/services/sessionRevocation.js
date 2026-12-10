// Signing out ends that session on the server, not only in the browser.
const RevokedSession = require('../models/RevokedSession');

const REFRESH_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000; // the longest a session token lives

async function revoke(sid) {
    if (!sid || typeof sid !== 'string') return;
    await RevokedSession.updateOne(
        { sid },
        { $setOnInsert: { sid, expiresAt: new Date(Date.now() + REFRESH_LIFETIME_MS) } },
        { upsert: true },
    );
}

async function isRevoked(sid) {
    if (!sid) return false; // tokens issued before session ids existed
    return !!(await RevokedSession.exists({ sid }));
}

module.exports = { revoke, isRevoked };
