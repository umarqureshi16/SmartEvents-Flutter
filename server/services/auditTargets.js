const User = require('../models/User');

/**
 * Adds `target: { name, email }` to audit entries about an account, so the
 * log says whose account was changed, not only that one was.
 */
async function withTargets(logs) {
    const ids = [...new Set(logs.filter((l) => l.targetType === 'user' && l.targetId).map((l) => String(l.targetId)))];
    if (!ids.length) return logs;
    const users = await User.find({ _id: { $in: ids } }).select('name email').lean();
    const byId = new Map(users.map((u) => [String(u._id), { name: u.name, email: u.email }]));
    return logs.map((l) => (l.targetType === 'user' && l.targetId ? { ...l, target: byId.get(String(l.targetId)) || { name: 'Deleted account' } } : l));
}

module.exports = { withTargets };
