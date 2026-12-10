/**
 * Admin console: user details, content moderation and announcements.
 * Used by admins and super admins (routes/adminRoutes.js); every change is
 * written to the audit log and the people affected are notified.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Event = require('../models/Event');
const Service = require('../models/Service');
const VendorDesign = require('../models/VendorDesign');
const Review = require('../models/Review');
const Booking = require('../models/Booking');
const VendorProfile = require('../models/VendorProfile');
const AuditLog = require('../models/AuditLog');
const Notification = require('../models/Notification');
const Announcement = require('../models/Announcement');
const notificationService = require('./notificationService');
const { emitToUser } = require('./socketManager');
const { BadRequestError, NotFoundError } = require('../utils/AppError');

const valid = (id) => mongoose.Types.ObjectId.isValid(id);
const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80);

async function audit(actor, { action, targetType, targetId, severity = 'info', metadata }) {
    try {
        await AuditLog.create({ action, actor: actor.id, targetType, targetId, severity, metadata, ipAddress: actor.ip, userAgent: actor.userAgent });
    } catch (err) {
        console.error('Audit log write failed:', err.message);
    }
}

// ------------------------------------------------------------------ users

/** Everything an admin needs to judge one account. */
async function userDetail(id) {
    if (!valid(id)) throw new NotFoundError('User not found.');
    const user = await User.findById(id).select('-password -resetPasswordToken -verificationToken -refreshTokens').lean();
    if (!user) throw new NotFoundError('User not found.');
    const uid = user._id;
    const profile = user.role === 'provider' ? await VendorProfile.findOne({ userId: uid }).select('businessName category location verified').lean() : null;
    const [asCustomer, asVendor, events, services, designs, reviews, disputes, recent] = await Promise.all([
        Booking.aggregate([{ $match: { customerId: uid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
        Booking.aggregate([{ $match: { vendorId: uid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
        Event.countDocuments({ createdBy: uid }).setOptions({ withHidden: true }),
        profile ? Service.countDocuments({ vendorId: profile._id }).setOptions({ withHidden: true }) : 0,
        VendorDesign.countDocuments({ vendor: uid }).setOptions({ withHidden: true }),
        Review.countDocuments({ user: uid }).setOptions({ withHidden: true }),
        Booking.countDocuments({ $or: [{ customerId: uid }, { vendorId: uid }], status: 'disputed' }),
        Booking.find({ $or: [{ customerId: uid }, { vendorId: uid }] }).sort({ createdAt: -1 }).limit(8)
            .populate('eventId', 'title').populate('customerId', 'name').populate('vendorId', 'name')
            .select('status offerPrice createdAt eventId customerId vendorId eventDetails').lean(),
    ]);
    const byStatus = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
    return {
        user,
        vendorProfile: profile,
        counts: { bookingsAsCustomer: byStatus(asCustomer), bookingsAsVendor: byStatus(asVendor), events, services, designs, reviews, openDisputes: disputes },
        recentBookings: recent.map((b) => ({
            id: b._id, status: b.status, price: b.offerPrice, createdAt: b.createdAt,
            title: b.eventId?.title || b.eventDetails?.eventType || 'Booking',
            customer: b.customerId?.name, vendor: b.vendorId?.name,
        })),
    };
}

// ------------------------------------------------------------------ content

const TYPES = {
    events: {
        model: Event, label: 'Event',
        find: (q) => (q ? { $or: [{ title: { $regex: escape(q), $options: 'i' } }, { location: { $regex: escape(q), $options: 'i' } }] } : {}),
        populate: [['createdBy', 'name email']],
        row: (d) => ({ title: d.title, subtitle: [d.category, d.location].filter(Boolean).join(' · '), price: d.price, owner: d.createdBy, image: d.image }),
        ownerId: (d) => d.createdBy?._id || d.createdBy,
    },
    services: {
        model: Service, label: 'Package',
        find: (q) => (q ? { title: { $regex: escape(q), $options: 'i' } } : {}),
        populate: [['vendorId', 'businessName userId']],
        row: (d) => ({ title: d.title, subtitle: d.category, price: d.price, owner: d.vendorId ? { _id: d.vendorId.userId, name: d.vendorId.businessName } : null, image: d.images?.[0] }),
        ownerId: (d) => d.vendorId?.userId,
    },
    designs: {
        model: VendorDesign, label: 'Design',
        find: (q) => ({ published: true, ...(q ? { title: { $regex: escape(q), $options: 'i' } } : {}) }),
        populate: [['vendor', 'name email']],
        row: (d) => ({ title: d.title, subtitle: [d.eventType, d.theme].filter(Boolean).join(' · '), price: d.totalCost, owner: d.vendor, image: d.image }),
        ownerId: (d) => d.vendor?._id || d.vendor,
    },
    reviews: {
        model: Review, label: 'Review',
        find: (q) => (q ? { comment: { $regex: escape(q), $options: 'i' } } : {}),
        populate: [['user', 'name email'], ['event', 'title createdBy']],
        row: (d) => ({ title: `${d.rating}★ on ${d.event?.title || 'an event'}`, subtitle: d.comment, owner: d.user, rating: d.rating, sentiment: d.sentiment?.label }),
        ownerId: (d) => d.user?._id || d.user,
    },
};

/** Listings across the platform for the admin console (hidden ones included). */
async function listContent({ type = 'events', q = '', status = 'all', page = 1 } = {}) {
    const t = TYPES[type];
    if (!t) throw new BadRequestError('Type must be events, services, designs or reviews.');
    const filter = t.find(String(q || '').trim());
    if (status === 'hidden') filter.hidden = true;
    if (status === 'visible') filter.hidden = { $ne: true };
    const limit = 25;
    const skip = (Math.max(1, Number(page) || 1) - 1) * limit;
    let query = t.model.find(filter).setOptions({ withHidden: true }).sort({ createdAt: -1 }).skip(skip).limit(limit);
    for (const [path, select] of t.populate) query = query.populate(path, select);
    const [docs, total] = await Promise.all([query.lean(), t.model.countDocuments(filter).setOptions({ withHidden: true })]);
    return {
        type, total, page: Math.max(1, Number(page) || 1), pages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => {
            const r = t.row(d);
            return {
                id: String(d._id), type, kind: t.label, ...r,
                owner: r.owner ? { id: String(r.owner._id || r.owner), name: r.owner.name || r.owner.businessName, email: r.owner.email } : null,
                hidden: Boolean(d.hidden), moderation: d.moderation || null, createdAt: d.createdAt,
            };
        }),
    };
}

/** Hide, restore or (reviews only) delete one listing. */
async function moderate(actor, type, id, { action, reason } = {}) {
    const t = TYPES[type];
    if (!t) throw new BadRequestError('Type must be events, services, designs or reviews.');
    if (!valid(id)) throw new NotFoundError(`${t.label} not found.`);
    if (!['hide', 'restore', 'delete'].includes(action)) throw new BadRequestError('Action must be hide, restore or delete.');
    if (action === 'delete' && type !== 'reviews') throw new BadRequestError('Only reviews can be deleted; hide other listings instead.');
    const why = String(reason || '').trim().slice(0, 300);
    if (action !== 'restore' && why.length < 5) throw new BadRequestError('Give a reason of at least 5 characters; the owner sees it.');

    let query = t.model.findById(id);
    for (const [path, select] of t.populate) query = query.populate(path, select);
    const doc = await query;
    if (!doc) throw new NotFoundError(`${t.label} not found.`);
    const title = t.row(doc.toObject()).title;
    const ownerId = t.ownerId(doc);

    if (action === 'delete') {
        await doc.deleteOne();
    } else {
        doc.hidden = action === 'hide';
        doc.moderation = action === 'hide' ? { reason: why, by: actor.id, at: new Date() } : undefined;
        await doc.save();
    }
    // A review's removal changes the vendor's rating and trust score.
    if (type === 'reviews' && doc.event?.createdBy) {
        await require('./trustScoreService').recalculateTrustScore(doc.event.createdBy).catch(() => {});
    }

    await audit(actor, {
        action: `CONTENT_${action.toUpperCase()}`, targetType: type.replace(/s$/, ''), targetId: doc._id,
        severity: action === 'restore' ? 'info' : 'warning', metadata: { title, reason: why || undefined },
    });
    if (ownerId) {
        const messages = {
            hide: `An admin hid your ${t.label.toLowerCase()} "${title}" from public view. Reason: ${why}`,
            restore: `Your ${t.label.toLowerCase()} "${title}" is visible again.`,
            delete: `An admin removed your review "${title}". Reason: ${why}`,
        };
        await notificationService.createNotification({ recipient: ownerId, title: action === 'restore' ? 'Listing restored' : 'Moderation notice', message: messages[action], type: 'system', relatedId: doc._id }).catch(() => {});
    }
    return { id: String(doc._id), type, hidden: action === 'hide', deleted: action === 'delete' };
}

// ------------------------------------------------------------------ announcements

/** Sends a notice to everyone or to one role (active accounts only). */
async function announce(actor, { title, message, audience = 'all' } = {}) {
    const t = String(title || '').trim();
    const m = String(message || '').trim();
    if (t.length < 3 || t.length > 120) throw new BadRequestError('Title must be 3 to 120 characters.');
    if (m.length < 5 || m.length > 1000) throw new BadRequestError('Message must be 5 to 1000 characters.');
    if (!['all', 'customer', 'provider', 'admin'].includes(audience)) throw new BadRequestError('Audience must be all, customer, provider or admin.');

    const filter = { status: { $ne: 'banned' } };
    if (audience === 'admin') filter.role = { $in: ['admin', 'superadmin'] };
    else if (audience !== 'all') filter.role = { customer: 'customer', provider: 'provider' }[audience];
    const ids = await User.find(filter).distinct('_id');

    const a = await Announcement.create({ title: t, message: m, audience, sentBy: actor.id, recipients: ids.length });
    for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        await Notification.insertMany(batch.map((r) => ({ recipient: r, title: t, message: m, type: 'system', relatedId: a._id, priority: 'high' })), { ordered: false });
        for (const r of batch) emitToUser(String(r), 'notification', { title: t, message: m, type: 'system', relatedId: a._id });
    }
    await audit(actor, { action: 'ANNOUNCEMENT_SENT', targetType: 'announcement', targetId: a._id, metadata: { title: t, audience, recipients: ids.length } });
    return a.toObject();
}

const listAnnouncements = () => Announcement.find().sort({ createdAt: -1 }).limit(30).populate('sentBy', 'name role').lean();

module.exports = { userDetail, listContent, moderate, announce, listAnnouncements };
