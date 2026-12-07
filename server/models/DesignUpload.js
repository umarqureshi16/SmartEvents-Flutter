const mongoose = require('mongoose');

/**
 * A picture someone uploaded into a Design Lab board. Its id is long and
 * random so the picture can be shown by link (an <img> sends no token).
 */
const designUploadSchema = new mongoose.Schema({
    _id: { type: String },
    board: { type: String, required: true, index: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    mime: { type: String, required: true },
    data: { type: Buffer, required: true },
    size: Number,
}, { timestamps: true });

module.exports = mongoose.model('DesignUpload', designUploadSchema);
