const mongoose = require('mongoose');

/**
 * A live request, like a ride request in inDrive: the organizer says what they
 * need, where, when and the price they offer; vendors of that kind nearby see
 * it at once and answer with their own price. The organizer picks one offer,
 * which becomes an ordinary confirmed booking.
 */
const point = new mongoose.Schema({
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], required: true }, // [lng, lat]
}, { _id: false });

const offerSchema = new mongoose.Schema({
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    price: { type: Number, required: true, min: 1 },
    message: { type: String, maxlength: 300 },
    distanceKm: { type: Number },
    status: { type: String, enum: ['pending', 'accepted', 'declined', 'withdrawn'], default: 'pending' },
}, { timestamps: true });

const liveRequestSchema = new mongoose.Schema({
    organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'], required: true },
    eventType: { type: String, required: true, maxlength: 60 },
    date: { type: Date, required: true },
    guests: { type: Number, min: 1, max: 100000 },
    notes: { type: String, maxlength: 500 },
    budget: { type: Number, required: true, min: 1 }, // base currency (US dollars), like every price
    placeLabel: { type: String, required: true, maxlength: 120 },
    location: { type: point, required: true },
    radiusKm: { type: Number, required: true, min: 1, max: 100 },
    status: { type: String, enum: ['open', 'booked', 'cancelled', 'expired'], default: 'open', index: true },
    expiresAt: { type: Date, required: true },
    offers: [offerSchema],
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
}, { timestamps: true });

liveRequestSchema.index({ location: '2dsphere' });
liveRequestSchema.index({ category: 1, status: 1, expiresAt: 1 });
liveRequestSchema.index({ 'offers.vendor': 1 });

module.exports = mongoose.model('LiveRequest', liveRequestSchema);
