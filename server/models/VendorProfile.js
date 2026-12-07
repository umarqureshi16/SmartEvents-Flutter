const mongoose = require('mongoose');

const vendorProfileSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    businessName: { type: String, required: true },
    description: { type: String },
    tagline: { type: String, maxlength: 140 },
    coverImage: { type: String },
    category: { type: String, enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'], required: true },
    location: { type: String, required: true }, // Used for location-based exposure
    portfolioImages: [{ type: String }], // URLs to images/videos
    rating: { type: Number, default: 0 },
    reviewsCount: { type: Number, default: 0 },
    isBoosted: { type: Boolean, default: false }, // For top vendor exposure
    earnings: { type: Number, default: 0 }, // For analytics
    packages: [{
        title: { type: String },
        price: { type: Number },
        description: { type: String },
        includes: [{ type: String }]
    }],
    blockedDates: [{ type: Date }],
    // Where the vendor works from and how far they travel, for live requests
    // (organizers nearby asking for a price, like a ride request). Optional.
    geo: {
        type: { type: String, enum: ['Point'] },
        coordinates: { type: [Number], default: undefined }, // [lng, lat]
    },
    geoLabel: { type: String, maxlength: 120 },
    serviceRadiusKm: { type: Number, min: 1, max: 100, default: 25 },
}, { timestamps: true });

vendorProfileSchema.index({ geo: '2dsphere' }, { sparse: true });

module.exports = mongoose.model('VendorProfile', vendorProfileSchema);
