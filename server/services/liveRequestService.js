/**
 * Live requests: an organizer asks nearby vendors for a price, like a ride
 * request in inDrive.
 *
 *  1. The organizer says what they need (category, event, date), where, how far
 *     vendors may come from, and the price they offer.
 *  2. Vendors of that category whose base is inside that distance (and who
 *     travel that far) see it at once and answer: take the organizer's price
 *     or ask their own. They can change or withdraw their offer while it is open.
 *  3. The organizer sees the offers live, nearest and cheapest first, and picks
 *     one. That becomes an ordinary booking, already confirmed with the price
 *     held in escrow, and the other vendors are told it was taken.
 *
 * Exact positions never leave the server: vendors see the area name and the
 * distance; organizers see the vendor's distance, not their address.
 */
const mongoose = require('mongoose');
const LiveRequest = require('../models/LiveRequest');
const VendorProfile = require('../models/VendorProfile');
const User = require('../models/User');
const Booking = require('../models/Booking');
const bookingService = require('./bookingService');
const notificationService = require('./notificationService');
const socketManager = require('./socketManager');
const { PLACES } = require('../utils/places');
const { BadRequestError, ConflictError, ForbiddenError, NotFoundError } = require('../utils/AppError');

const HOURS_OPEN = 48;
const MAX_KM = 100;
const { COUNTRIES, normalise } = require('../config/regions');
const { rateFor } = require('./rates');

const whole = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
/** A stored (US dollar) amount in the recipient's own currency, e.g. "PKR 84,000". */
async function priceFor(userId, usd) {
    const user = await User.findById(userId).select('locale').lean();
    const currency = COUNTRIES[normalise(user?.locale).country]?.currency || 'USD';
    if (currency === 'USD') return `$${whole(usd)}`;
    const rate = await rateFor(currency).catch(() => null);
    return rate ? `${currency} ${whole(usd * rate)}` : `$${whole(usd)}`;
}
const toPoint = ({ lat, lng }) => ({ type: 'Point', coordinates: [Number(lng), Number(lat)] });
const round1 = (n) => Math.round(n * 10) / 10;

/** Great-circle distance in km. */
function distanceKm([lng1, lat1], [lng2, lat2]) {
    const rad = (d) => (d * Math.PI) / 180;
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const validId = (id, what) => {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundError(`${what} not found.`);
};

const notify = (recipient, title, message, relatedId, event, payload) => {
    notificationService.createNotification({ recipient, title, message, type: 'booking', relatedId, priority: 'high' }).catch(() => {});
    socketManager.emitToUser(String(recipient), event, payload);
};

/** Closes requests whose time ran out (checked whenever they are read). */
async function expireOld() {
    await LiveRequest.updateMany({ status: 'open', expiresAt: { $lte: new Date() } }, { status: 'expired' });
}

// ------------------------------------------------------------------ vendor base

async function vendorProfile(vendorId) {
    const profile = await VendorProfile.findOne({ userId: vendorId });
    if (!profile) throw new NotFoundError('Set up your vendor profile first.');
    return profile;
}

async function myLocation(vendorId) {
    const p = await vendorProfile(vendorId);
    const c = p.geo?.coordinates;
    return { set: Boolean(c?.length === 2), label: p.geoLabel || null, serviceRadiusKm: p.serviceRadiusKm || 25, category: p.category };
}

async function setLocation(vendorId, { lat, lng, label, serviceRadiusKm }) {
    const p = await vendorProfile(vendorId);
    p.geo = toPoint({ lat, lng });
    p.geoLabel = label;
    p.serviceRadiusKm = serviceRadiusKm;
    await p.save();
    return myLocation(vendorId);
}

// ------------------------------------------------------------------ organizer

async function create(organizerId, body) {
    const date = new Date(body.date);
    if (date < new Date(Date.now() - 24 * 3600 * 1000)) throw new BadRequestError('The event date cannot be in the past.');
    const location = toPoint(body.location);
    const req = await LiveRequest.create({
        organizer: organizerId,
        category: String(body.category),
        eventType: body.eventType,
        date,
        guests: body.guests,
        notes: body.notes,
        budget: body.budget,
        placeLabel: body.location.label,
        location,
        radiusKm: body.radiusKm,
        expiresAt: new Date(Date.now() + HOURS_OPEN * 3600 * 1000),
    });

    // Vendors of this kind whose base is within the organizer's distance and
    // who also travel that far.
    const near = await VendorProfile.find({
        category: String(body.category),
        geo: { $nearSphere: { $geometry: location, $maxDistance: body.radiusKm * 1000 } },
    }).select('userId geo serviceRadiusKm').limit(200).lean();
    const active = new Set((await User.find({ _id: { $in: near.map((v) => v.userId) }, status: 'active' }).select('_id').lean()).map((u) => String(u._id)));
    const reached = near.filter((v) => active.has(String(v.userId)) && distanceKm(v.geo.coordinates, location.coordinates) <= (v.serviceRadiusKm || 25));
    for (const v of reached) {
        const km = round1(distanceKm(v.geo.coordinates, location.coordinates));
        notify(v.userId, 'New request near you', `${body.eventType} ${body.category} in ${body.location.label} (${km} km away), offering ${await priceFor(v.userId, body.budget)}.`, req._id, 'live-request', { requestId: String(req._id) });
    }
    return { request: await shapeForOrganizer(req.toObject()), vendorsNotified: reached.length };
}

async function shapeForOrganizer(r) {
    const vendorIds = r.offers.map((o) => o.vendor);
    const [users, profiles] = await Promise.all([
        User.find({ _id: { $in: vendorIds } }).select('name').lean(),
        VendorProfile.find({ userId: { $in: vendorIds } }).select('userId businessName rating reviewsCount').lean(),
    ]);
    const name = new Map(users.map((u) => [String(u._id), u.name]));
    const prof = new Map(profiles.map((p) => [String(p.userId), p]));
    const offers = r.offers
        .filter((o) => o.status !== 'withdrawn')
        .map((o) => {
            const p = prof.get(String(o.vendor));
            return {
                id: String(o._id), vendorId: String(o.vendor), vendor: p?.businessName || name.get(String(o.vendor)) || 'Vendor',
                rating: p?.rating || 0, reviews: p?.reviewsCount || 0,
                price: o.price, message: o.message, distanceKm: o.distanceKm, status: o.status, updatedAt: o.updatedAt,
            };
        })
        .sort((a, b) => a.price - b.price || a.distanceKm - b.distanceKm);
    return {
        id: String(r._id), category: r.category, eventType: r.eventType, date: r.date, guests: r.guests, notes: r.notes,
        budget: r.budget, placeLabel: r.placeLabel, radiusKm: r.radiusKm, status: r.status, expiresAt: r.expiresAt,
        booking: r.booking ? String(r.booking) : null, createdAt: r.createdAt, offers,
    };
}

async function mine(organizerId) {
    await expireOld();
    const list = await LiveRequest.find({ organizer: organizerId }).sort({ createdAt: -1 }).limit(30).lean();
    return Promise.all(list.map(shapeForOrganizer));
}

async function ownRequest(organizerId, id) {
    validId(id, 'Request');
    await expireOld();
    const r = await LiveRequest.findById(id);
    if (!r) throw new NotFoundError('Request not found.');
    if (String(r.organizer) !== String(organizerId)) throw new ForbiddenError('This is not your request.');
    return r;
}

async function cancel(organizerId, id) {
    const r = await ownRequest(organizerId, id);
    if (r.status !== 'open') throw new ConflictError(`This request is already ${r.status}.`);
    r.status = 'cancelled';
    await r.save();
    for (const o of r.offers.filter((x) => x.status === 'pending')) {
        notify(o.vendor, 'Request closed', `The organizer closed their ${r.eventType} request in ${r.placeLabel}.`, r._id, 'live-request', { requestId: String(r._id) });
    }
    return shapeForOrganizer(r.toObject());
}

/** The organizer picks an offer: it becomes a confirmed booking at that price. */
async function accept(organizerId, id, offerId) {
    const r = await ownRequest(organizerId, id);
    if (r.status !== 'open') throw new ConflictError(`This request is already ${r.status}.`);
    const offer = r.offers.id(offerId);
    if (!offer || offer.status !== 'pending') throw new ConflictError('This offer is no longer available.');

    // The booking records the organizer's offer, then the vendor's answer, which
    // the organizer accepts, exactly like a negotiation that ended in agreement.
    const booking = await bookingService.createBooking({
        vendorId: offer.vendor,
        eventDetails: { eventType: r.eventType, date: r.date, location: r.placeLabel, budget: r.budget, message: r.notes || `Live request: ${r.category}` },
        offerPrice: r.budget,
        message: r.notes || `Live request: ${r.category}`,
    }, organizerId);
    await Booking.updateOne({ _id: booking._id }, {
        $set: { offerPrice: offer.price, status: 'negotiating' },
        $push: { negotiationHistory: { price: offer.price, message: offer.message || 'Offer from a live request', action: 'counter', offeredBy: offer.vendor } },
    });
    await bookingService.updateStatus(booking._id, 'confirmed', organizerId);

    // Claim the request atomically, so two quick taps cannot book twice.
    const claimed = await LiveRequest.findOneAndUpdate({ _id: r._id, status: 'open' }, { status: 'booked', booking: booking._id }, { new: true });
    if (!claimed) throw new ConflictError('This request was already closed.');
    for (const o of claimed.offers) {
        if (String(o._id) === String(offer._id)) o.status = 'accepted';
        else if (o.status === 'pending') o.status = 'declined';
    }
    await claimed.save();

    notify(offer.vendor, 'Your offer was accepted', `${r.eventType} on ${r.date.toDateString()} for ${await priceFor(offer.vendor, offer.price)}. The booking is confirmed.`, booking._id, 'live-offer-accepted', { requestId: String(r._id), bookingId: String(booking._id) });
    for (const o of claimed.offers.filter((x) => x.status === 'declined')) {
        notify(o.vendor, 'Request booked', `The organizer chose another offer for ${r.eventType} in ${r.placeLabel}.`, r._id, 'live-request', { requestId: String(r._id) });
    }
    return { request: await shapeForOrganizer(claimed.toObject()), bookingId: String(booking._id) };
}

// ------------------------------------------------------------------ vendor

async function nearby(vendorId) {
    await expireOld();
    const p = await vendorProfile(vendorId);
    const here = p.geo?.coordinates;
    if (!here || here.length !== 2) return { needsLocation: true, requests: [] };
    const reach = p.serviceRadiusKm || 25;
    const rows = await LiveRequest.aggregate([
        { $geoNear: { near: { type: 'Point', coordinates: here }, distanceField: 'meters', maxDistance: MAX_KM * 1000, spherical: true, query: { category: String(p.category), status: 'open', expiresAt: { $gt: new Date() } } } },
        { $limit: 100 },
    ]);
    const visible = rows.filter((r) => r.meters / 1000 <= Math.min(r.radiusKm, reach) && String(r.organizer) !== String(vendorId));
    const organizers = new Map((await User.find({ _id: { $in: visible.map((r) => r.organizer) } }).select('name').lean()).map((u) => [String(u._id), u.name]));
    return {
        needsLocation: false,
        location: { label: p.geoLabel, serviceRadiusKm: reach },
        requests: visible.map((r) => {
            const mineOffer = r.offers.find((o) => String(o.vendor) === String(vendorId));
            return {
                id: String(r._id), category: r.category, eventType: r.eventType, date: r.date, guests: r.guests, notes: r.notes,
                budget: r.budget, placeLabel: r.placeLabel, distanceKm: round1(r.meters / 1000), expiresAt: r.expiresAt,
                organizer: String(organizers.get(String(r.organizer)) || 'Organizer').split(' ')[0],
                offers: r.offers.filter((o) => o.status === 'pending').length,
                myOffer: mineOffer ? { id: String(mineOffer._id), price: mineOffer.price, message: mineOffer.message, status: mineOffer.status } : null,
            };
        }),
    };
}

async function openRequestFor(vendorId, id) {
    validId(id, 'Request');
    await expireOld();
    const [r, p] = await Promise.all([LiveRequest.findById(id), vendorProfile(vendorId)]);
    if (!r) throw new NotFoundError('Request not found.');
    if (r.status !== 'open') throw new ConflictError(`This request is already ${r.status}.`);
    if (r.category !== p.category) throw new ForbiddenError(`This request is for ${r.category}, not ${p.category}.`);
    const here = p.geo?.coordinates;
    if (!here || here.length !== 2) throw new ConflictError('Set where you work from first.');
    const km = distanceKm(here, r.location.coordinates);
    if (km > Math.min(r.radiusKm, p.serviceRadiusKm || 25)) throw new ForbiddenError('This request is outside your area.');
    return { r, km: round1(km) };
}

async function offer(vendorId, id, { price, message }) {
    const { r, km } = await openRequestFor(vendorId, id);
    let o = r.offers.find((x) => String(x.vendor) === String(vendorId));
    if (o && o.status !== 'pending' && o.status !== 'withdrawn') throw new ConflictError('Your offer was already answered.');
    if (o) Object.assign(o, { price, message, distanceKm: km, status: 'pending' });
    else r.offers.push({ vendor: vendorId, price, message, distanceKm: km });
    await r.save();
    o = r.offers.find((x) => String(x.vendor) === String(vendorId));
    const who = (await VendorProfile.findOne({ userId: vendorId }).select('businessName').lean())?.businessName || 'A vendor';
    notify(r.organizer, 'New offer', `${who} (${km} km away) offers ${await priceFor(r.organizer, price)} for your ${r.eventType} request.`, r._id, 'live-offer', { requestId: String(r._id) });
    return { id: String(o._id), price: o.price, message: o.message, status: o.status, distanceKm: km };
}

async function withdraw(vendorId, id) {
    validId(id, 'Request');
    const r = await LiveRequest.findById(id);
    if (!r) throw new NotFoundError('Request not found.');
    const o = r.offers.find((x) => String(x.vendor) === String(vendorId));
    if (!o || o.status !== 'pending') throw new ConflictError('You have no open offer on this request.');
    o.status = 'withdrawn';
    await r.save();
    socketManager.emitToUser(String(r.organizer), 'live-offer', { requestId: String(r._id) });
    return { withdrawn: true };
}

module.exports = { places: () => PLACES, myLocation, setLocation, create, mine, cancel, accept, nearby, offer, withdraw, distanceKm };
