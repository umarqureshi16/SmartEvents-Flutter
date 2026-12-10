const mongoose = require('mongoose');

// A signed-in session that was signed out. Its access and refresh tokens share
// the session id (`sid`), so a copy of either stops working at once instead of
// at its expiry. Each entry is removed by MongoDB once those tokens would have
// expired anyway.
const revokedSessionSchema = new mongoose.Schema({
    sid: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
});
revokedSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('RevokedSession', revokedSessionSchema);
