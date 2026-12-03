const mongoose = require('mongoose');

/** A notice an admin sent to everyone or to one group of users. */
const announcementSchema = new mongoose.Schema({
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 1000 },
    audience: { type: String, enum: ['all', 'customer', 'provider', 'admin'], default: 'all' },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipients: { type: Number, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('Announcement', announcementSchema);
