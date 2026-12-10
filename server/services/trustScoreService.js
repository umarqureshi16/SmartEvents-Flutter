const User = require('../models/User');
const Booking = require('../models/Booking');
const Review = require('../models/Review');
const Event = require('../models/Event');
const { asObjectId } = require('../utils/ids');

// How much each signal counts. A signal the vendor has no data for yet is left
// out and the others are scaled up, so the score always rests on real
// evidence: one is not given points (or docked) for what has not happened.
const W_COMPLETION = 55;
const W_RATING = 35;
const W_BASE = 10;

// Penalties applied after the weighted score.
const PENALTY_LOST_DISPUTE = 8;
const PENALTY_NO_SHOW = 5;

/**
 * Works out a vendor's trust score and every part of it.
 *
 *   completion = completed / (completed + cancelled by the vendor + no-shows)
 *   rating     = average of the customers' real reviews, 1..5 mapped to 0..1
 *   score      = (55 x completion + 35 x rating + 10) / (weights in use) x 100
 *                - 8 per dispute lost - 5 per no-show, clamped to 0..100
 *
 * A vendor with no reviews and no concluded bookings has no score yet
 * (score: null, shown as "New"): there is nothing to judge.
 */
async function computeTrust(vendorRef) {
    const vendorId = asObjectId(vendorRef, 'Invalid vendor id.');
    const [completed, cancelled, noShows, lostDisputes, eventIds] = await Promise.all([
        Booking.countDocuments({ vendorId, status: 'completed' }),
        Booking.countDocuments({ vendorId, status: 'cancelled', cancelledBy: vendorId }),
        Booking.countDocuments({ vendorId, status: 'no_show' }),
        Booking.countDocuments({ vendorId, disputeOutcome: 'refunded_customer' }),
        Event.find({ createdBy: vendorId }).distinct('_id'),
    ]);
    const reviews = eventIds.length ? await Review.find({ event: { $in: eventIds.map((e) => asObjectId(String(e))) } }).select('rating').lean() : [];
    const concluded = completed + cancelled + noShows;
    const avgRating = reviews.length ? reviews.reduce((t, r) => t + r.rating, 0) / reviews.length : 0;

    const parts = {
        completed, cancelledByVendor: cancelled, noShows, lostDisputes, concluded,
        reviews: reviews.length, averageRating: Math.round(avgRating * 10) / 10,
    };
    const analytics = {
        completedEvents: completed,
        averageRating: reviews.length ? Number(avgRating.toFixed(2)) : 0,
        cancellationRate: concluded ? Number((cancelled / concluded).toFixed(3)) : 0,
    };

    if (!reviews.length && !concluded) {
        return { score: null, isNew: true, ...parts, analytics, explanation: 'New vendor: the score appears after the first customer review or finished booking.' };
    }

    const completionRate = concluded ? completed / concluded : null;
    const ratingScore = reviews.length ? (avgRating - 1) / 4 : null;
    const weight = W_BASE + (completionRate != null ? W_COMPLETION : 0) + (ratingScore != null ? W_RATING : 0);
    const scale = 100 / weight;
    const points = {
        completion: completionRate != null ? Math.round(W_COMPLETION * completionRate * scale) : null,
        rating: ratingScore != null ? Math.round(W_RATING * ratingScore * scale) : null,
        base: Math.round(W_BASE * scale),
        penalties: lostDisputes * PENALTY_LOST_DISPUTE + noShows * PENALTY_NO_SHOW,
    };
    // The most each part can give, after scaling (for the breakdown bars).
    const max = {
        completion: completionRate != null ? Math.round(W_COMPLETION * scale) : 0,
        rating: ratingScore != null ? Math.round(W_RATING * scale) : 0,
        base: points.base,
    };
    const raw = scale * (W_BASE + (completionRate ?? 0) * (completionRate != null ? W_COMPLETION : 0) + (ratingScore ?? 0) * (ratingScore != null ? W_RATING : 0));
    const score = Math.round(Math.max(0, Math.min(100, raw - points.penalties)));

    const using = [
        ratingScore != null && `${reviews.length} customer review${reviews.length === 1 ? '' : 's'} (average ${parts.averageRating}★)`,
        completionRate != null && `${completed} of ${concluded} booking${concluded === 1 ? '' : 's'} completed`,
    ].filter(Boolean).join(' and ');
    return {
        score, isNew: false, ...parts, analytics,
        completionRate: completionRate != null ? Math.round(completionRate * 100) : null,
        points, max,
        explanation: `Based on ${using}. Completion counts up to 55, customer rating up to 35 and 10 is a base; a part with no data yet is left out and the others scaled up. Minus 8 per dispute lost and 5 per no-show.`,
    };
}

/** Recalculates and stores a vendor's trust score. Returns the score (null for a new vendor). */
async function recalculateTrustScore(vendorId) {
    try {
        const t = await computeTrust(vendorId);
        await User.findByIdAndUpdate(vendorId, {
            trustScore: t.score,
            'analytics.completedEvents': t.analytics.completedEvents,
            'analytics.averageRating': t.analytics.averageRating,
            'analytics.cancellationRate': t.analytics.cancellationRate,
        });
        return t.score;
    } catch (err) {
        console.error('Error recalculating trust score:', err);
        return null;
    }
}

/** Brings every vendor's stored score up to date (run once at start-up). */
async function recalculateAllVendors() {
    const ids = await User.find({ role: 'provider' }).distinct('_id');
    for (const id of ids) await recalculateTrustScore(id);
    return ids.length;
}

module.exports = { computeTrust, recalculateTrustScore, recalculateAllVendors };
