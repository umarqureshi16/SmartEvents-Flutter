const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema({
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorProfile', required: true },
    title: { type: String, required: true },
    price: { type: Number, required: true },
    description: { type: String, required: true },
    eventType: { type: String, required: true }, // e.g., wedding, birthday
    // The vendor field this package belongs to; when empty, the vendor profile's category applies.
    category: { type: String, enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup', null], default: null },
    images: [{ type: String }],
    isAvailable: { type: Boolean, default: true }
}, { timestamps: true });

// Admins can hide it from public lists (see plugins/moderation.js).
serviceSchema.plugin(require('./plugins/moderation'));

module.exports = mongoose.model('Service', serviceSchema);
