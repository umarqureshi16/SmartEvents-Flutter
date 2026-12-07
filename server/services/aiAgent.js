/**
 * Smartie as an operator: the user describes a task in plain language and the
 * model picks one of the actions below through tool calling.
 *
 * Safety model
 *  - Each action lists the roles allowed to use it; the model is only shown the
 *    actions for the caller's role, and execute() checks the role again.
 *  - Read-only actions run straight away so the model can look things up.
 *  - Actions that change data are never run by the model. They come back to
 *    the client as a proposal; they only run when the user confirms, through
 *    POST /ai/agent/execute, which re-validates the arguments.
 *  - Every change goes through the same services and audit log as the normal
 *    screens, so the assistant can never do more than the user could by hand.
 */
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const { z } = require('zod');

const User = require('../models/User');
const Event = require('../models/Event');
const Booking = require('../models/Booking');
const Service = require('../models/Service');
const VendorProfile = require('../models/VendorProfile');
const AuditLog = require('../models/AuditLog');
const { complete } = require('./groqClient');
const { BadRequestError, ForbiddenError, NotFoundError, ConflictError } = require('../utils/AppError');

const ADMINS = ['admin', 'superadmin'];
const ALL = ['customer', 'provider', 'admin', 'superadmin'];
const ELEVATED = (r) => r === 'admin' || r === 'superadmin';
const EVENT_CATEGORIES = ['Wedding', 'Corporate', 'Concert', 'Birthday', 'Conference', 'Exhibition'];
const MAX_STEPS = 4;
const MAX_HISTORY = 12;

const audit = async (actor, entry) => {
    try {
        await AuditLog.create({ actor: actor.id, ipAddress: actor.ip, severity: 'info', ...entry, metadata: { ...(entry.metadata || {}), via: 'ai-assistant' } });
    } catch (err) {
        console.error('Audit log write failed:', err.message);
    }
};

const findUserByEmail = async (email) => {
    const user = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (!user) throw new NotFoundError(`No user found with the email ${email}.`);
    return user;
};

/**
 * Runs an existing Express handler with the caller's identity, so actions whose
 * rules live in a controller (tickets, reviews) behave exactly as in the UI.
 */
async function callHandler(handler, actor, body = {}, params = {}) {
    let status = 200;
    let payload;
    const res = {
        status(code) { status = code; return this; },
        json(data) { payload = data; return this; },
    };
    const req = { body, params, query: {}, ip: actor.ip, user: { id: actor.id, _id: actor.id, role: actor.role }, get: () => '' };
    let thrown;
    await handler(req, res, (err) => { thrown = err; });
    if (thrown) throw thrown;
    if (status >= 400) {
        const message = payload?.message || 'That action could not be completed.';
        throw status === 403 ? new ForbiddenError(message) : status === 404 ? new NotFoundError(message) : status === 409 ? new ConflictError(message) : new BadRequestError(message);
    }
    return payload;
}

const bookingSummary = (b, role) => ({
    bookingId: String(b._id),
    event: b.eventId?.title,
    status: b.status,
    currentPrice: b.offerPrice,
    previousPrice: b.lastPrice,
    lastMoveBy: (() => {
        const last = b.negotiationHistory?.[b.negotiationHistory.length - 1];
        if (!last) return undefined;
        return String(last.offeredBy) === String(b.customerId?._id || b.customerId) ? 'customer' : 'provider';
    })(),
    with: role === 'provider' ? b.customerId?.name : b.vendorId?.name,
    escrow: b.escrow?.status,
});

// Models sometimes send a list as text ('["a","b"]' or 'a, b'); accept both.
// An empty or "null" value counts as not given.
const list = (inner) => z.preprocess((v) => {
    if (v === null) return undefined;
    if (typeof v !== 'string') return v;
    if (/^(null|undefined|none|)$/i.test(v.trim())) return undefined;
    try { const parsed = JSON.parse(v); if (Array.isArray(parsed)) return parsed; } catch { /* not JSON */ }
    return v.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
}, z.array(inner).optional());
const oid = z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid id');
const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Use a date such as 2026-12-20');

/* ------------------------------------------------------------------ actions */

const ACTIONS = {
    /* ---------- read-only (run immediately) ---------- */
    find_users: {
        roles: ADMINS, mutating: false,
        description: 'Search users by name or email, optionally filtered by role or status.',
        params: { query: { type: 'string' }, role: { type: 'string', enum: ALL }, status: { type: 'string', enum: ['active', 'restricted', 'banned'] } },
        schema: z.object({ query: z.string().max(100).optional(), role: z.enum(ALL).optional(), status: z.enum(['active', 'restricted', 'banned']).optional() }),
        run: async ({ query, role, status }) => {
            const filter = {};
            if (query) {
                const rx = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                filter.$or = [{ name: rx }, { email: rx }];
            }
            if (role) filter.role = role;
            if (status) filter.status = status;
            const users = await User.find(filter).select('name email role status trustScore createdAt').limit(15).lean();
            return { count: users.length, users: users.map((u) => ({ name: u.name, email: u.email, role: u.role, status: u.status || 'active', trustScore: u.trustScore })) };
        },
    },
    platform_stats: {
        roles: ADMINS, mutating: false,
        description: 'Platform totals: users by role, events, bookings by status, open disputes and agreed revenue.',
        params: {}, schema: z.object({}),
        run: async () => {
            const [byRole, events, byStatus, revenue] = await Promise.all([
                User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
                Event.countDocuments(),
                Booking.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
                Booking.aggregate([{ $match: { status: { $in: ['confirmed', 'completed'] } } }, { $group: { _id: null, total: { $sum: '$offerPrice' } } }]),
            ]);
            const toObj = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
            const bookings = toObj(byStatus);
            return { usersByRole: toObj(byRole), events, bookingsByStatus: bookings, openDisputes: bookings.disputed || 0, agreedRevenue: revenue[0]?.total || 0 };
        },
    },
    list_disputes: {
        roles: ADMINS, mutating: false,
        description: 'List bookings that are currently under dispute, with their ids.',
        params: {}, schema: z.object({}),
        run: async () => {
            const rows = await Booking.find({ status: 'disputed' }).populate('customerId', 'name email').populate('vendorId', 'name email').populate('eventId', 'title').limit(20).lean();
            return rows.map((b) => ({ bookingId: String(b._id), event: b.eventId?.title, customer: b.customerId?.email, provider: b.vendorId?.email, amount: b.offerPrice }));
        },
    },
    search_events: {
        roles: ALL, mutating: false,
        description: 'Search published events by text, category or maximum price. Returns event ids.',
        params: { query: { type: 'string' }, category: { type: 'string', enum: EVENT_CATEGORIES }, maxPrice: { type: 'number' } },
        schema: z.object({ query: z.string().max(100).optional(), category: z.enum(EVENT_CATEGORIES).optional(), maxPrice: z.coerce.number().positive().optional() }),
        run: async ({ query, category, maxPrice }) => {
            const filter = { status: { $ne: 'cancelled' } };
            if (query) filter.title = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            if (category) filter.category = category;
            if (maxPrice) filter.price = { $lte: maxPrice };
            const blocked = await User.find({ status: { $in: ['banned', 'restricted'] } }).distinct('_id');
            if (blocked.length) filter.createdBy = { $nin: blocked };
            const events = await Event.find(filter).select('title category price date location').limit(10).lean();
            return events.map((e) => ({ eventId: String(e._id), title: e.title, category: e.category, price: e.price, date: e.date, location: e.location }));
        },
    },
    my_bookings: {
        roles: ['customer', 'provider'], mutating: false,
        description: "The caller's own bookings with status, price and the other party.",
        params: {}, schema: z.object({}),
        run: async (_a, actor) => {
            const key = actor.role === 'provider' ? 'vendorId' : 'customerId';
            const rows = await Booking.find({ [key]: actor.id }).populate('eventId', 'title').populate('customerId', 'name').populate('vendorId', 'name').sort({ createdAt: -1 }).limit(20).lean();
            return rows.map((b) => bookingSummary(b, actor.role));
        },
    },
    my_events: {
        roles: ['provider'], mutating: false,
        description: "The provider's own event listings with ids, prices, dates and status.",
        params: {}, schema: z.object({}),
        run: async (_a, actor) => {
            const rows = await Event.find({ createdBy: actor.id }).setOptions({ withHidden: true }).select('title category price date capacity location status hidden').sort({ date: 1 }).lean();
            return rows.map((e) => ({ eventId: String(e._id), title: e.title, category: e.category, price: e.price, date: e.date, capacity: e.capacity, location: e.location, status: e.status }));
        },
    },
    my_services: {
        roles: ['provider'], mutating: false,
        description: "The provider's service packages with ids and prices.",
        params: {}, schema: z.object({}),
        run: async (_a, actor) => {
            const profile = await VendorProfile.findOne({ userId: actor.id }).lean();
            if (!profile) return { services: [], note: 'No vendor profile yet.' };
            const rows = await Service.find({ vendorId: profile._id }).lean();
            return { business: profile.businessName, category: profile.category, blockedDates: profile.blockedDates, services: rows.map((s) => ({ serviceId: String(s._id), title: s.title, price: s.price, eventType: s.eventType })) };
        },
    },
    revenue_summary: {
        roles: ['provider'], mutating: false,
        description: 'Revenue totals for the provider: released, held in escrow, pending offers and completed bookings.',
        params: {}, schema: z.object({}),
        run: async (_a, actor) => {
            const rows = await Booking.find({ vendorId: actor.id }).select('status offerPrice escrow').lean();
            const sum = (f) => rows.filter(f).reduce((t, b) => t + (b.escrow?.amount ?? b.offerPrice ?? 0), 0);
            return {
                releasedToYou: sum((b) => b.escrow?.status === 'released'),
                heldInEscrow: sum((b) => b.escrow?.status === 'held'),
                openOffers: rows.filter((b) => ['pending', 'negotiating'].includes(b.status)).length,
                completedBookings: rows.filter((b) => b.status === 'completed').length,
                totalBookings: rows.length,
            };
        },
    },
    my_tickets: {
        roles: ['customer'], mutating: false,
        description: "The customer's entry passes with event, pass number and status.",
        params: {}, schema: z.object({}),
        run: async (_a, actor) => {
            const Ticket = require('../models/Ticket');
            const rows = await Ticket.find({ attendee: actor.id }).populate('event', 'title date').sort({ createdAt: -1 }).limit(20).lean();
            return rows.map((t) => ({ ticketNumber: t.ticketNumber, event: t.event?.title, date: t.event?.date, status: t.status, type: t.ticketType }));
        },
    },

    /* ---------- booking moves (customer and provider) ---------- */
    counter_offer: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Send a counter-offer on one of your bookings. Use my_bookings first to get the booking id.',
        params: { bookingId: { type: 'string' }, price: { type: 'number' }, message: { type: 'string' } },
        required: ['bookingId', 'price'],
        schema: z.object({ bookingId: oid, price: z.coerce.number().positive(), message: z.string().max(500).optional() }),
        summary: (a) => `Counter-offer ${a.price} on booking ${a.bookingId}${a.message ? ` with the note "${a.message}"` : ''}`,
        run: async (a, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.negotiate(a.bookingId, a.price, a.message || '', actor.id);
            return { message: `Counter-offer of ${a.price} sent. The other party sees it live.` };
        },
    },
    accept_offer: {
        roles: ['customer', 'provider'], mutating: true,
        description: "Accept the other party's latest offer on a booking, confirming it and holding the amount in escrow.",
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        summary: (a) => `Accept the current offer on booking ${a.bookingId}`,
        run: async ({ bookingId }, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.updateStatus(bookingId, 'confirmed', actor.id);
            return { message: 'Offer accepted. The booking is confirmed and the amount is held in escrow.' };
        },
    },
    reject_offer: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Reject the current offer on a booking and close the negotiation.',
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        summary: (a) => `Reject the offer on booking ${a.bookingId}`,
        run: async ({ bookingId }, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.updateStatus(bookingId, 'rejected', actor.id);
            return { message: 'Offer rejected.' };
        },
    },
    cancel_booking: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Cancel or withdraw a booking. Held escrow is refunded to the customer.',
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        summary: (a) => `Cancel booking ${a.bookingId}`,
        run: async ({ bookingId }, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.updateStatus(bookingId, 'cancelled', actor.id);
            return { message: 'Booking cancelled.' };
        },
    },
    complete_booking: {
        roles: ['customer'], mutating: true,
        description: 'Confirm the event was delivered. This marks the booking complete and releases escrow to the provider.',
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        summary: (a) => `Mark booking ${a.bookingId} complete and release escrow to the provider`,
        run: async ({ bookingId }, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.updateStatus(bookingId, 'completed', actor.id);
            return { message: 'Booking completed. Escrow released to the provider.' };
        },
    },
    raise_dispute: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Raise a dispute on a confirmed or completed booking, with a reason of at least 10 characters.',
        params: { bookingId: { type: 'string' }, reason: { type: 'string' } }, required: ['bookingId', 'reason'],
        schema: z.object({ bookingId: oid, reason: z.string().min(10).max(1000) }),
        summary: (a) => `Raise a dispute on booking ${a.bookingId}: "${a.reason}"`,
        run: async ({ bookingId, reason }, actor) => {
            const bookingService = require('./bookingService');
            await bookingService.raiseDispute(bookingId, reason, actor.id);
            return { message: 'Dispute raised. An administrator will review it.' };
        },
    },

    /* ---------- Design Studio (customer and vendor on a booking) ---------- */
    view_design: {
        roles: ['customer', 'provider'], mutating: false,
        description: "A booking's design brief, decor concepts (with tiers, palettes, costs) and the latest design messages.",
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        run: async ({ bookingId }, actor) => {
            const d = await require('./designService').getDesign(bookingId, actor.id);
            return { ...d, concepts: d.concepts.map((c) => ({ conceptId: String(c._id), title: c.title, tier: c.tier, totalCost: c.totalCost, selected: c.selected, palette: c.palette, elements: c.elements })), messages: d.messages.slice(-6) };
        },
    },
    update_design_brief: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Update the shared design brief of a booking: theme, style, colours (hex like #c9a227), decor budget, guest count, notes.',
        params: {
            bookingId: { type: 'string' }, theme: { type: 'string' }, style: { type: 'string' },
            colors: { type: 'array', items: { type: 'string' } }, budget: { type: 'number' }, guestCount: { type: 'number' }, notes: { type: 'string' },
        },
        required: ['bookingId'],
        schema: z.object({
            bookingId: oid, theme: z.string().max(120).optional(), style: z.string().max(120).optional(),
            colors: list(z.string().max(30)).transform((c) => require('./vendorDesignService').toHex(c)).optional(),
            budget: z.coerce.number().min(0).optional(), guestCount: z.coerce.number().int().min(0).optional(), notes: z.string().max(2000).optional(),
        }),
        summary: (a) => `Update the design brief of booking ${a.bookingId}: ${Object.entries(a).filter(([k]) => k !== 'bookingId').map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join(' ') : v}`).join(', ')}`,
        run: async ({ bookingId, ...brief }, actor) => {
            await require('./designService').updateBrief(bookingId, actor.id, brief);
            return { message: 'Design brief updated. The other party sees it live in the Design Studio.' };
        },
    },
    generate_design_concepts: {
        roles: ['customer', 'provider'], mutating: true,
        description: 'Draft three decor concepts (Essential, Signature, Luxe) for a booking from its design brief, all within its budget.',
        params: { bookingId: { type: 'string' } }, required: ['bookingId'],
        schema: z.object({ bookingId: oid }),
        summary: (a) => `Draft three decor concepts for booking ${a.bookingId}`,
        run: async ({ bookingId }, actor) => {
            const d = await require('./designService').generateConcepts(bookingId, actor.id);
            const fresh = d.concepts.filter((c) => !c.selected).slice(-3);
            return { message: `Drafted ${fresh.length} concepts: ${fresh.map((c) => `${c.tier} "${c.title}" (${c.totalCost})`).join('; ')}. Open the booking's Design Studio to compare and choose one.` };
        },
    },

    /* ---------- passes and reviews ---------- */
    get_pass: {
        roles: ['customer'], mutating: true,
        description: 'Get an entry pass (QR) for an event. Use search_events to find the event id.',
        params: { eventId: { type: 'string' }, ticketType: { type: 'string', enum: ['General', 'VIP'] } }, required: ['eventId'],
        schema: z.object({ eventId: oid, ticketType: z.enum(['General', 'VIP']).optional() }),
        summary: (a) => `Get a ${a.ticketType || 'General'} pass for event ${a.eventId}`,
        run: async (a, actor) => {
            const out = await callHandler(require('../controllers/ticketController').purchaseTicket, actor, a);
            return { message: 'Pass issued. It is in your ticket wallet with its QR code.', ticketNumber: out?.data?.ticketNumber };
        },
    },
    leave_review: {
        roles: ['customer'], mutating: true,
        description: 'Review an event you have a confirmed or completed booking for (rating 1 to 5).',
        params: { eventId: { type: 'string' }, rating: { type: 'number' }, comment: { type: 'string' } }, required: ['eventId', 'rating', 'comment'],
        schema: z.object({ eventId: oid, rating: z.coerce.number().int().min(1).max(5), comment: z.string().min(3).max(1000) }),
        summary: (a) => `Leave a ${a.rating}-star review on event ${a.eventId}: "${a.comment}"`,
        run: async (a, actor) => {
            await callHandler(require('../controllers/reviewController').createReview, actor, a);
            return { message: 'Review posted.' };
        },
    },
    check_in_pass: {
        roles: ['provider', 'admin', 'superadmin'], mutating: true,
        description: 'Check a guest in at the gate using the pass number (for example TKT-...).',
        params: { ticketNumber: { type: 'string' } }, required: ['ticketNumber'],
        schema: z.object({ ticketNumber: z.string().min(4).max(80) }),
        summary: (a) => `Check in pass ${a.ticketNumber}`,
        run: async (a, actor) => {
            const out = await callHandler(require('../controllers/ticketController').scanCheckInTicket, actor, a);
            return { message: out?.message || `Pass ${a.ticketNumber} checked in.` };
        },
    },

    /* ---------- provider listings ---------- */
    update_event: {
        roles: ['provider'], mutating: true,
        description: 'Change one of your events: title, price, date, capacity, location or description. Use my_events for the id.',
        params: {
            eventId: { type: 'string' }, title: { type: 'string' }, price: { type: 'number' }, date: { type: 'string' },
            capacity: { type: 'number' }, location: { type: 'string' }, description: { type: 'string' }, image: { type: 'string' },
        },
        required: ['eventId'],
        schema: z.object({
            eventId: oid, title: z.string().min(3).max(120).optional(), price: z.coerce.number().positive().optional(),
            date: isoDate.optional(), capacity: z.coerce.number().int().positive().optional(),
            location: z.string().min(2).max(120).optional(), description: z.string().min(10).max(2000).optional(), image: z.string().url().optional(),
        }),
        summary: (a) => `Update event ${a.eventId}: ${Object.entries(a).filter(([k]) => k !== 'eventId').map(([k, v]) => `${k} = ${v}`).join(', ')}`,
        run: async ({ eventId, ...changes }, actor) => {
            const eventService = require('./eventService');
            if (changes.date) changes.date = new Date(changes.date);
            const ev = await eventService.updateEvent(eventId, changes, actor.id);
            return { message: `Event "${ev.title}" updated.` };
        },
    },
    delete_my_event: {
        roles: ['provider'], mutating: true,
        description: 'Delete one of your own events. Events with live bookings cannot be deleted.',
        params: { eventId: { type: 'string' } }, required: ['eventId'],
        schema: z.object({ eventId: oid }),
        summary: (a) => `Delete your event ${a.eventId}`,
        run: async ({ eventId }, actor) => {
            const eventService = require('./eventService');
            await eventService.deleteEvent(eventId, actor.id, actor.role);
            return { message: 'Event deleted.' };
        },
    },
    unblock_date: {
        roles: ['provider'], mutating: true,
        description: 'Remove a blocked date from your availability calendar.',
        params: { date: { type: 'string', description: 'ISO date, e.g. 2026-12-24' } }, required: ['date'],
        schema: z.object({ date: isoDate }),
        summary: (a) => `Unblock ${a.date} on your calendar`,
        run: async ({ date }, actor) => {
            const day = new Date(date);
            const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
            const end = new Date(start.getTime() + 86400000);
            await VendorProfile.updateOne({ userId: actor.id }, { $pull: { blockedDates: { $gte: start, $lt: end } } });
            return { message: `${date} is available again.` };
        },
    },

    /* ---------- changes (need the user's confirmation) ---------- */
    set_user_status: {
        roles: ADMINS, mutating: true,
        description: 'Ban, restrict or reinstate (make active) a user, identified by email.',
        params: { email: { type: 'string' }, status: { type: 'string', enum: ['active', 'restricted', 'banned'] } },
        required: ['email', 'status'],
        schema: z.object({ email: z.string().email(), status: z.enum(['active', 'restricted', 'banned']) }),
        summary: (a) => `${a.status === 'active' ? 'Reinstate' : a.status === 'banned' ? 'Ban' : 'Restrict'} the user ${a.email}`,
        run: async ({ email, status }, actor) => {
            const target = await findUserByEmail(email);
            if (String(target._id) === actor.id) throw new BadRequestError('You cannot change the status of your own account.');
            if (ELEVATED(target.role) && actor.role !== 'superadmin') throw new ForbiddenError('Only a super admin can change an admin-level account.');
            target.status = status;
            await target.save();
            const action = status === 'active' ? 'USER_REINSTATE' : status === 'banned' ? 'USER_BAN' : 'USER_RESTRICT';
            await audit(actor, { action, targetType: 'user', targetId: target._id, severity: status === 'active' ? 'info' : 'critical' });
            return { message: `${target.name} (${target.email}) is now ${status}.` };
        },
    },
    change_user_role: {
        roles: ADMINS, mutating: true,
        description: 'Change the role of a user, identified by email. Only a super admin can grant or remove admin-level roles.',
        params: { email: { type: 'string' }, role: { type: 'string', enum: ALL } },
        required: ['email', 'role'],
        schema: z.object({ email: z.string().email(), role: z.enum(ALL) }),
        summary: (a) => `Change the role of ${a.email} to ${a.role}`,
        run: async ({ email, role }, actor) => {
            const target = await findUserByEmail(email);
            if (role === 'superadmin') throw new BadRequestError('There is only one Super Admin, who signs in with the access code.');
            if (String(target._id) === actor.id) throw new BadRequestError('You cannot change your own role.');
            if (actor.role !== 'superadmin' && (ELEVATED(role) || ELEVATED(target.role))) {
                throw new ForbiddenError('Only a super admin can grant or change admin-level roles.');
            }
            target.role = role;
            await target.save();
            await audit(actor, { action: 'USER_ROLE_CHANGED', targetType: 'user', targetId: target._id, severity: 'critical', metadata: { newRole: role } });
            return { message: `${target.name} (${target.email}) is now a ${role}.` };
        },
    },
    create_user: {
        roles: ADMINS, mutating: true,
        description: 'Create a new user account. A one-time temporary password is generated and shown to you once.',
        params: { name: { type: 'string' }, email: { type: 'string' }, role: { type: 'string', enum: ALL } },
        required: ['name', 'email', 'role'],
        schema: z.object({ name: z.string().min(2).max(80), email: z.string().email(), role: z.enum(ALL) }),
        summary: (a) => `Create a ${a.role} account for ${a.name} <${a.email}>`,
        run: async ({ name, email, role }, actor) => {
            if (role === 'superadmin') throw new BadRequestError('There is only one Super Admin, who signs in with the access code.');
            if (ELEVATED(role) && actor.role !== 'superadmin') throw new ForbiddenError('Only a super admin can create admin-level accounts.');
            const normalized = email.toLowerCase().trim();
            if (await User.findOne({ email: normalized })) throw new ConflictError('An account with this email already exists.');
            const tempPassword = `Se${crypto.randomBytes(6).toString('hex')}#${crypto.randomInt(100, 999)}`;
            const user = await User.create({ name, email: normalized, role, password: await bcrypt.hash(tempPassword, 10), isEmailVerified: true });
            if (role === 'provider') {
                await VendorProfile.create({ userId: user._id, businessName: name, category: 'catering', location: 'Not specified yet' }).catch(() => {});
            }
            await audit(actor, { action: 'USER_CREATED', targetType: 'user', targetId: user._id, severity: ELEVATED(role) ? 'critical' : 'info', metadata: { role } });
            return { message: `Created ${role} account for ${name} (${normalized}).`, temporaryPassword: tempPassword, note: 'Share this password privately; the user should change it after signing in.' };
        },
    },
    resolve_dispute: {
        roles: ADMINS, mutating: true,
        description: 'Rule on a disputed booking: refund the customer or release the money to the provider. Use list_disputes to get the booking id.',
        params: { bookingId: { type: 'string' }, resolution: { type: 'string', enum: ['refunded_customer', 'released_vendor'] } },
        required: ['bookingId', 'resolution'],
        schema: z.object({ bookingId: oid, resolution: z.enum(['refunded_customer', 'released_vendor']) }),
        summary: (a) => `Resolve dispute on booking ${a.bookingId}: ${a.resolution === 'refunded_customer' ? 'refund the customer' : 'release the money to the provider'}`,
        run: async ({ bookingId, resolution }, actor) => {
            const { resolveDispute } = require('./disputeService');
            await resolveDispute({ bookingId, resolution, actorId: actor.id, ipAddress: actor.ip });
            return { message: `Dispute on booking ${bookingId} resolved (${resolution.replace('_', ' ')}).` };
        },
    },
    delete_event: {
        roles: ['superadmin'], mutating: true,
        description: 'Delete an event by id. Events with live bookings cannot be deleted.',
        params: { eventId: { type: 'string' } }, required: ['eventId'],
        schema: z.object({ eventId: oid }),
        summary: (a) => `Delete event ${a.eventId}`,
        run: async ({ eventId }, actor) => {
            const eventService = require('./eventService');
            await eventService.deleteEvent(eventId, actor.id, actor.role);
            await audit(actor, { action: 'EVENT_DELETED', targetType: 'event', targetId: eventId, severity: 'warning' });
            return { message: `Event ${eventId} deleted.` };
        },
    },
    create_event: {
        roles: ['provider'], mutating: true,
        description: 'Publish a new event listing that customers can make offers on.',
        params: {
            title: { type: 'string' }, category: { type: 'string', enum: EVENT_CATEGORIES }, date: { type: 'string', description: 'ISO date, e.g. 2026-12-20' },
            price: { type: 'number' }, capacity: { type: 'number' }, location: { type: 'string' }, description: { type: 'string' },
            image: { type: 'string', description: 'optional photo link (https://...)' },
        },
        required: ['title', 'category', 'date', 'price', 'capacity', 'location', 'description'],
        schema: z.object({
            title: z.string().min(3).max(120), category: z.enum(EVENT_CATEGORIES), date: isoDate,
            price: z.coerce.number().positive(), capacity: z.coerce.number().int().positive(),
            location: z.string().min(2).max(120), description: z.string().min(10).max(2000), image: z.string().url().optional(),
        }),
        summary: (a) => `Publish "${a.title}" (${a.category}) on ${a.date} in ${a.location}, price ${a.price}, capacity ${a.capacity}${a.image ? ', with a photo' : ''}`,
        run: async (a, actor) => {
            const eventService = require('./eventService');
            const ev = await eventService.createEvent({ ...a, date: new Date(a.date) }, actor.id);
            return { message: `Event "${ev.title}" published.`, eventId: String(ev._id) };
        },
    },
    create_service: {
        roles: ['provider'], mutating: true,
        description: 'Add a service package to your vendor profile.',
        params: {
            title: { type: 'string' }, price: { type: 'number' }, description: { type: 'string' },
            eventType: { type: 'string', description: 'Kind of event the package is for, e.g. wedding, birthday, corporate' },
            category: { type: 'string', enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'], description: 'Vendor field of this package; defaults to your profile category' },
        },
        required: ['title', 'price'],
        schema: z.object({
            title: z.string().min(3).max(120), price: z.coerce.number().positive(),
            description: z.string().max(1000).optional(), eventType: z.string().min(2).max(40).optional(),
            category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']).optional(),
        }),
        summary: (a) => `Add service package "${a.title}" at ${a.price}${a.category ? ` (${a.category})` : ''}`,
        run: async (a, actor) => {
            const profile = await VendorProfile.findOne({ userId: actor.id });
            if (!profile) throw new BadRequestError('Create your vendor profile first.');
            const service = await Service.create({
                vendorId: profile._id, title: a.title, price: a.price,
                description: a.description || a.title, eventType: a.eventType || 'general', category: a.category || null,
            });
            return { message: `Service "${service.title}" added.` };
        },
    },
    block_date: {
        roles: ['provider'], mutating: true,
        description: 'Block a date on your availability calendar so customers cannot book it.',
        params: { date: { type: 'string', description: 'ISO date, e.g. 2026-12-24' } }, required: ['date'],
        schema: z.object({ date: isoDate }),
        summary: (a) => `Block ${a.date} on your calendar`,
        run: async ({ date }, actor) => {
            await VendorProfile.findOneAndUpdate({ userId: actor.id }, { $addToSet: { blockedDates: new Date(date) } }, { upsert: true });
            return { message: `${date} is now blocked.` };
        },
    },
    my_plans: {
        roles: ['customer'], mutating: false,
        description: "The organizer's event plans: each plan's tasks (venue, catering, invitations, logistics, final review...) with due dates, the vendor field that can do them, and whether they are done.",
        params: {}, required: [],
        schema: z.object({}),
        run: async (_a, actor) => {
            const plans = await require('./planService').listPlans(actor.id);
            if (!plans.length) return { message: 'No plans yet. Offer to create one with create_plan.' };
            return plans.map((p) => ({
                planId: String(p._id), title: p.title, eventType: p.eventType, date: new Date(p.date).toISOString().slice(0, 10),
                done: `${p.tasks.filter((t) => t.status === 'done').length}/${p.tasks.length}`,
                tasks: p.tasks.map((t) => ({ taskId: String(t._id), title: t.title, due: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null, field: t.category, status: t.status })),
            }));
        },
    },
    create_plan: {
        roles: ['customer'], mutating: true,
        description: 'Create an end-to-end planning checklist for an event (venue booking, catering, decoration, invitations, logistics, final review), with due dates counted back from the event date. Give bookingId to plan around an existing booking, or a title, eventType and date.',
        params: { title: { type: 'string' }, eventType: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD, the first day' }, days: { type: 'number', description: 'how many days the event runs (e.g. 3 for a three-day conference); default 1' }, location: { type: 'string' }, budget: { type: 'number' }, bookingId: { type: 'string' } },
        required: [],
        schema: z.object({ title: z.string().max(120).optional(), eventType: z.string().max(60).optional(), date: isoDate.optional(), days: z.coerce.number().int().min(1).max(30).optional(), location: z.string().max(120).optional(), budget: z.coerce.number().min(0).optional(), bookingId: oid.optional() })
            .refine((a) => a.bookingId || (a.title && a.date), 'Give a booking, or a title and a date.'),
        summary: (a) => (a.bookingId ? `Create a planning checklist for booking ${a.bookingId}` : `Create a planning checklist for "${a.title}" (${a.eventType || 'event'}) on ${a.date}${a.days > 1 ? ` for ${a.days} days` : ''}${a.location ? ` in ${a.location}` : ''}`),
        run: async (a, actor) => {
            const p = await require('./planService').createPlan(actor.id, a);
            return { message: `Plan "${p.title}" is ready with ${p.tasks.length} tasks: ${p.tasks.map((t) => `${t.title} (${t.daysBefore === 1 ? '1 day' : `${t.daysBefore} days`} before${t.status === 'done' ? ', done' : ''})`).join('; ')}. It is on your dashboard.`, planId: String(p._id) };
        },
    },
    set_plan_task: {
        roles: ['customer'], mutating: true,
        description: 'Mark a task of an event plan as done, or back to to-do. Use my_plans for the plan id; the task can be its id or its title (for example "Invitations").',
        params: { planId: { type: 'string' }, task: { type: 'string' }, status: { type: 'string', enum: ['done', 'todo'] } },
        required: ['planId', 'task', 'status'],
        schema: z.object({ planId: oid, task: z.string().min(1).max(120), status: z.enum(['done', 'todo']) }),
        summary: (a) => `Mark "${a.task}" as ${a.status === 'done' ? 'done' : 'to do'} in plan ${a.planId}`,
        run: async (a, actor) => {
            const p = await require('./planService').setTaskStatus(actor.id, a.planId, a.task, a.status);
            return { message: `Updated. ${p.tasks.filter((t) => t.status === 'done').length} of ${p.tasks.length} tasks are done.` };
        },
    },
    add_plan_task: {
        roles: ['customer'], mutating: true,
        description: 'Add a task to an event plan, for example "Book a makeup artist" 30 days before.',
        params: { planId: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, daysBefore: { type: 'number' } },
        required: ['planId', 'title'],
        schema: z.object({ planId: oid, title: z.string().min(2).max(120), description: z.string().max(600).optional(), daysBefore: z.coerce.number().int().min(0).optional() }),
        summary: (a) => `Add the task "${a.title}"${a.daysBefore != null ? ` (${a.daysBefore} days before)` : ''} to plan ${a.planId}`,
        run: async (a, actor) => {
            await require('./planService').addTask(actor.id, a.planId, a);
            return { message: `Added "${a.title}" to the plan.` };
        },
    },
    find_packages: {
        roles: ALL, mutating: false,
        description: 'List the packages vendors offer in one field (venue, catering, decoration, photography, music, makeup), cheapest first, with price, vendor, city and star rating. Optional maxPrice and location.',
        params: { category: { type: 'string', enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'] }, maxPrice: { type: 'number' }, location: { type: 'string' } },
        required: ['category'],
        schema: z.object({ category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']), maxPrice: z.coerce.number().positive().optional(), location: z.string().max(80).optional() }),
        run: async (a) => {
            const list = await require('./planService').packages(a);
            if (!list.length) return { message: `No ${a.category} packages match right now.` };
            return list.slice(0, 10).map((p) => ({ packageId: String(p._id), title: p.title, price: p.price, vendor: p.vendor.businessName, city: p.vendor.location, stars: p.vendor.reviewsCount ? `${p.vendor.rating}/5 (${p.vendor.reviewsCount})` : 'no reviews yet', description: String(p.description || '').slice(0, 140) }));
        },
    },
    book_package: {
        roles: ['customer'], mutating: true,
        description: 'Book a vendor package: sends an opening offer to the vendor (the package price unless the user names one), dated for the event of a plan when planId is given. Use find_packages for the package id.',
        params: { serviceId: { type: 'string', description: 'packageId from find_packages' }, planId: { type: 'string' }, offerPrice: { type: 'number' }, message: { type: 'string' } },
        required: ['serviceId'],
        schema: z.object({ serviceId: oid, planId: oid.optional(), offerPrice: z.coerce.number().positive().optional(), message: z.string().max(500).optional() }),
        summary: (a) => `Book package ${a.serviceId} with an offer of ${a.offerPrice ?? 'its listed price'}${a.planId ? ` for plan ${a.planId}` : ''}`,
        run: async (a, actor) => {
            const b = await require('./planService').bookPackage(actor.id, a);
            return { message: 'Offer sent to the vendor. When they accept, the matching task in your plan is ticked off automatically.', bookingId: String(b._id) };
        },
    },
    budget_plan: {
        roles: ['customer'], mutating: false,
        description: 'Spread a total budget over real vendor packages, one per field (venue, catering, decoration, photography, makeup, music), best-rated that fit, with alternatives. Use when the organizer says how much they want to spend, e.g. "I have 1500 for my nikah in Lahore". Optional fields limits which vendor fields to include.',
        params: {
            budget: { type: 'number' }, eventType: { type: 'string' }, city: { type: 'string' },
            fields: { type: 'array', items: { type: 'string', enum: ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'] } },
        },
        required: ['budget'],
        schema: z.object({
            budget: z.coerce.number().positive(), eventType: z.string().max(60).optional(), city: z.string().max(80).optional(),
            fields: list(z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'])).optional(),
        }),
        run: async (a) => {
            const p = await require('./budgetPlanner').planBudget(a);
            return {
                budget: p.budget, total: p.total, remaining: p.remaining,
                picks: p.items.map((i) => (i.package
                    ? { field: i.field, packageId: String(i.package._id), title: i.package.title, price: i.package.price, vendor: i.package.vendor.businessName, stars: i.package.vendor.reviewsCount ? i.package.vendor.rating : 'new', alternatives: i.alternatives.map((x) => `${x.title} (${x.vendor.businessName}) ${x.price}`) }
                    : { field: i.field, none: i.note })),
                next: 'To book these, call book_bundle with the packageIds, a title and the event date.',
            };
        },
    },
    book_bundle: {
        roles: ['customer'], mutating: true,
        description: 'Book several vendor packages at once for one event: creates the event plan and sends an offer to each vendor at the package price. Use after budget_plan; needs the event date.',
        params: {
            serviceIds: { type: 'array', items: { type: 'string' }, description: 'packageIds from budget_plan or find_packages' },
            title: { type: 'string' }, eventType: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD, the first day' }, days: { type: 'number', description: 'how many days the event runs (e.g. 3 for a three-day conference); default 1' }, city: { type: 'string' },
        },
        required: ['serviceIds', 'date'],
        schema: z.object({ serviceIds: list(oid).refine((v) => Array.isArray(v) && v.length > 0, 'choose at least one package'), title: z.string().max(120).optional(), eventType: z.string().max(60).optional(), date: isoDate, days: z.coerce.number().int().min(1).max(30).optional(), city: z.string().max(80).optional() }),
        summary: (a) => `Create the plan "${a.title || a.eventType || 'event'}" on ${a.date}${a.days > 1 ? ` for ${a.days} days` : ''}${a.city ? ` in ${a.city}` : ''} and send offers for ${a.serviceIds.length} package${a.serviceIds.length === 1 ? '' : 's'}`,
        run: async (a, actor) => {
            const r = await require('./budgetPlanner').bookBundle(actor.id, a);
            return { message: `Plan created and ${r.sent.length} offer${r.sent.length === 1 ? '' : 's'} sent${r.failed.length ? `; ${r.failed.length} could not be sent (${r.failed.map((f) => f.reason).join('; ')})` : ''}. Track replies under In negotiation on your dashboard.`, planId: r.planId };
        },
    },
    find_designs: {
        roles: ALL, mutating: false,
        description: 'Published vendor designs (decor or service looks with itemised costs and a colour palette), cheapest first. Optional eventType and maxCost.',
        params: { eventType: { type: 'string' }, maxCost: { type: 'number' } },
        required: [],
        schema: z.object({ eventType: z.string().max(60).optional(), maxCost: z.coerce.number().positive().optional() }),
        run: async (a) => {
            const list = await require('./vendorDesignService').browse(a);
            if (!list.length) return { message: 'No published designs match yet.' };
            return list.slice(0, 10).map((d) => ({ designId: String(d._id), title: d.title, price: d.totalCost, vendor: d.vendorProfile?.businessName, eventType: d.eventType, items: d.elements.map((e) => e.item).join(', ') }));
        },
    },
    book_design: {
        roles: ['customer'], mutating: true,
        description: "Book a vendor's published design: sends an offer at its price (or the organizer's price) and puts the design in the booking's Design Studio. Needs the event date.",
        params: { designId: { type: 'string' }, date: { type: 'string' }, location: { type: 'string' }, offerPrice: { type: 'number' } },
        required: ['designId', 'date'],
        schema: z.object({ designId: oid, date: isoDate, location: z.string().max(120).optional(), offerPrice: z.coerce.number().positive().optional() }),
        summary: (a) => `Book design ${a.designId} for ${a.date}${a.offerPrice ? ` at ${a.offerPrice}` : ' at its listed price'}`,
        run: async (a, actor) => {
            const b = await require('./vendorDesignService').book(actor.id, a.designId, a);
            return { message: 'Offer sent with the design attached. Open the booking to discuss it in the Design Studio.', bookingId: String(b._id) };
        },
    },
    generate_design: {
        roles: ['provider'], mutating: true,
        description: 'Create a new design for your profile with AI: theme, style, event type and the price it should come to. Saved as a draft; publish it with publish_design.',
        params: {
            theme: { type: 'string' }, style: { type: 'string' }, eventType: { type: 'string' }, budget: { type: 'number', description: 'the price of the design' },
            colors: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' }, image: { type: 'string', description: 'optional photo link' },
        },
        required: ['budget'],
        schema: z.object({
            theme: z.string().max(120).optional(), style: z.string().max(120).optional(), eventType: z.string().max(60).optional(),
            budget: z.coerce.number().positive(), colors: list(z.string().max(30)).optional(),
            notes: z.string().max(600).optional(), image: z.string().url().optional(),
        }),
        summary: (a) => `Draft a design for a ${a.eventType || 'event'}${a.theme ? `, theme ${a.theme}` : ''}${a.style ? `, style ${a.style}` : ''}${a.colors?.length ? `, colours ${a.colors.join(' ')}` : ''}, costing up to ${a.budget}`,
        run: async (a, actor) => {
            // People say "maroon and gold"; the palette stores hex codes.
            const d = await require('./vendorDesignService').generate(actor.id, { ...a, colors: require('./vendorDesignService').toHex(a.colors) });
            return { message: `Drafted "${d.title}" at ${d.totalCost}: ${d.elements.map((e) => `${e.item} ${e.cost}`).join(', ')}. It is a draft; say "publish it" or open Design studio to edit.`, designId: String(d._id) };
        },
    },
    my_designs: {
        roles: ['provider'], mutating: false,
        description: 'Your designs (drafts and published) with price and items.',
        params: {}, required: [], schema: z.object({}),
        run: async (_a, actor) => (await require('./vendorDesignService').mine(actor.id)).map((d) => ({ designId: String(d._id), title: d.title, price: d.totalCost, published: d.published, eventType: d.eventType })),
    },
    publish_design: {
        roles: ['provider'], mutating: true,
        description: 'Publish or unpublish one of your designs on your profile, and optionally change its title, price or photo. Use my_designs for the id.',
        params: { designId: { type: 'string' }, published: { type: 'boolean' }, title: { type: 'string' }, price: { type: 'number' }, image: { type: 'string' } },
        required: ['designId'],
        schema: z.object({ designId: oid, published: z.boolean().optional(), title: z.string().max(120).optional(), price: z.coerce.number().positive().optional(), image: z.string().url().optional() }),
        summary: (a) => `${a.published === false ? 'Unpublish' : 'Publish'} design ${a.designId}${a.price ? ` at ${a.price}` : ''}${a.title ? ` as "${a.title}"` : ''}`,
        run: async (a, actor) => {
            const d = await require('./vendorDesignService').update(actor.id, a.designId, { published: a.published ?? true, title: a.title, totalCost: a.price, image: a.image });
            return { message: `"${d.title}" is ${d.published ? 'now on your profile' : 'hidden from your profile'} at ${d.totalCost}.` };
        },
    },
    list_bookings: {
        roles: ADMINS, mutating: false,
        description: 'Bookings across the platform, newest first. Optional status (open, pending, negotiating, confirmed, completed, disputed, cancelled) and a search by organizer, vendor or event name.',
        params: { status: { type: 'string' }, q: { type: 'string' } },
        required: [],
        schema: z.object({ status: z.string().max(20).optional(), q: z.string().max(80).optional() }),
        run: async (a) => {
            const r = await require('./adminOverview').listBookings({ ...a, limit: 15 });
            return { total: r.total, bookings: r.items.map((b) => `${b.title}: ${b.organizer} with ${b.vendor}, ${b.status}, ${b.price}`) };
        },
    },
    revenue_report: {
        roles: ADMINS, mutating: false,
        description: 'Business overview: accounts by role and sign-ups, bookings by status, gross booking value, escrow held, released, refunded, the 2.5% platform fee, revenue by month, by vendor field and top vendors.',
        params: {}, required: [], schema: z.object({}),
        run: async () => require('./adminOverview').overview(),
    },
    make_offer: {
        roles: ['customer'], mutating: true,
        description: 'Book an event: sends an opening price offer to its vendor ("book", "reserve" and "make an offer" all mean this). If the user gives no price, leave offerPrice out and the asking price is used. Use search_events to find the event id.',
        params: { eventId: { type: 'string' }, offerPrice: { type: 'number' }, message: { type: 'string' } },
        required: ['eventId'],
        schema: z.object({ eventId: oid, offerPrice: z.coerce.number().positive().optional(), message: z.string().max(500).optional() }),
        summary: (a) => `Book event ${a.eventId} with an offer of ${a.offerPrice ?? 'the asking price'}${a.message ? ` and the note "${a.message}"` : ''}`,
        run: async (a, actor) => {
            const bookingService = require('./bookingService');
            const offerPrice = a.offerPrice ?? (await Event.findById(a.eventId).select('price').lean())?.price;
            if (!offerPrice) throw new BadRequestError('Event not found.');
            const booking = await bookingService.createBooking({ ...a, offerPrice }, actor.id);
            return { message: 'Offer sent. The provider has been notified.', bookingId: String(booking._id) };
        },
    },
};

/* ------------------------------------------------------------------ helpers */

const actionsFor = (role) => Object.entries(ACTIONS).filter(([, a]) => a.roles.includes(role));

const toolsFor = (role) => actionsFor(role).map(([name, a]) => ({
    type: 'function',
    function: {
        name,
        description: a.description + (a.mutating ? ' (The user will be asked to confirm before this runs.)' : ''),
        parameters: { type: 'object', properties: a.params, required: a.required || [] },
    },
}));

function systemPrompt(actor) {
    const can = actionsFor(actor.role).map(([n, a]) => `- ${n}: ${a.description}`).join('\n');
    return [
        `You are Smartie, the AI assistant of SmartEvents, an event services marketplace.`,
        `You are helping ${actor.name}, whose role is ${actor.role}. Today is ${new Date().toISOString().slice(0, 10)}.`,
        `You can carry out tasks by calling these tools:`,
        can,
        `Rules:`,
        `- Use a tool whenever the user asks you to look something up or to do something you have a tool for.`,
        `- Never reply that you will or need to look something up: call the tool in this same reply, then answer.`,
        `- Look things up first when you need an id instead of guessing: my_bookings for bookings, my_events for your events,`,
        `  search_events for events, list_disputes for disputes, find_users for accounts. Refer to things by name when you reply, not by id.`,
        `- When the user names a booking or event in words (for example "the Royal Palm offer"), find it first, then act on it.`,
        `- Never invent emails, ids, prices or dates. If a required detail is missing, ask one short question.`,
        `- For tools that change data, call the tool; the user will see a confirmation card. Do not claim the change is done.`,
        `- If the user asks for something your role cannot do, say so plainly.`,
        `- Booking or making an offer on an event is only possible from a customer (Organizer) account. If a vendor, admin or super admin asks to book, explain that and suggest signing in with their Organizer account.`,
        `- For planning ("plan my wedding", "what is left", "mark invitations done") use the plan tools; to fill a task, find_packages in its field, then book_package.`,
        `- When an organizer gives a total budget ("I have 1500 for my nikah"), call budget_plan, list the picks with prices and the total, then offer to book them with book_bundle (ask for the date if missing).`,
        `- Vendors can draft designs with generate_design and publish them with publish_design; organizers can browse them with find_designs and book with book_design.`,
        `- Keep answers short and practical. Plain text, no JSON.`,
    ].join('\n');
}

/** Replaces raw ids in a confirmation summary with names the user recognises. */
async function humanise(summary, args, actor) {
    let out = summary;
    try {
        if (args.bookingId) {
            const b = await Booking.findById(args.bookingId).populate('eventId', 'title').populate('customerId', 'name').populate('vendorId', 'name').lean();
            if (b) {
                const other = String(b.customerId?._id) === actor.id ? b.vendorId?.name : b.customerId?.name;
                out = out.replace(`booking ${args.bookingId}`, `the "${b.eventId?.title || 'booking'}" booking${other ? ` with ${other}` : ''}`);
            }
        }
        if (args.eventId) {
            const e = await Event.findById(args.eventId).select('title').lean();
            if (e) out = out.replace(new RegExp(`(your )?event ${args.eventId}`), `"${e.title}"`);
        }
        if (args.planId) {
            const p = await require('../models/EventPlan').findById(args.planId).select('title').lean();
            if (p) out = out.replace(`plan ${args.planId}`, `the "${p.title}" plan`);
        }
        if (args.designId) {
            const d = await require('../models/VendorDesign').findById(args.designId).select('title').lean();
            if (d) out = out.replace(`design ${args.designId}`, `the "${d.title}" design`);
        }
        if (args.serviceId) {
            const s = await Service.findById(args.serviceId).populate('vendorId', 'businessName').lean();
            if (s) out = out.replace(`package ${args.serviceId}`, `the "${s.title}" package from ${s.vendorId?.businessName || 'the vendor'}`);
        }
        // Amounts in tool arguments are US dollars; show them on the card in
        // the user's own currency, as the chat does (e.g. "PKR 140,000").
        const amounts = ['price', 'offerPrice', 'budget'].map((k) => args[k]).filter((v) => typeof v === 'number' && v > 0);
        if (amounts.length) {
            const { COUNTRIES, normalise } = require('../config/regions');
            const locale = normalise((await User.findById(actor.id).select('locale').lean())?.locale);
            const currency = COUNTRIES[locale.country]?.currency || 'USD';
            const rate = currency === 'USD' ? 1 : await require('./rates').rateFor(currency);
            const fmt = (usd) => (currency === 'USD' ? `$${usd.toLocaleString('en-US')}` : `${currency} ${Math.round(usd * rate).toLocaleString('en-US')}`);
            for (const v of amounts) out = out.replace(new RegExp(`(^|[^\\w.,])${String(v).replace('.', '\\.')}(?![\\w.,])`), (m, pre) => `${pre}${fmt(v)}`);
        }
    } catch { /* keep the plain summary */ }
    return out;
}

function validate(name, args, role) {
    const action = ACTIONS[name];
    if (!action) throw new BadRequestError(`Unknown action: ${name}`);
    if (!action.roles.includes(role)) throw new ForbiddenError('Your role is not allowed to perform this action.');
    const parsed = action.schema.safeParse(args || {});
    if (!parsed.success) {
        const issue = parsed.error.issues?.[0];
        throw new BadRequestError(`Invalid details for ${name}: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'check the values'}.`);
    }
    return { action, args: parsed.data };
}

/* ------------------------------------------------------------------ entry points */

/**
 * One conversational turn. Runs read-only tools itself; stops and returns a
 * proposal as soon as the model asks for a change.
 */
/*
 * Short memory of each user's recent tool results (ids included), so a follow-up
 * like "publish it" or "book them" can refer to what Smartie just found or made.
 * The chat history from the browser only carries the visible text.
 */
const MEMORY_MS = 30 * 60 * 1000;
const recent = new Map(); // userId -> [{ at, name, text }]
function remember(userId, name, result) {
    const list = (recent.get(userId) || []).filter((r) => Date.now() - r.at < MEMORY_MS);
    list.push({ at: Date.now(), name, text: JSON.stringify(result).slice(0, 1500) });
    recent.set(userId, list.slice(-6));
}
function memoryNote(userId) {
    const list = (recent.get(userId) || []).filter((r) => Date.now() - r.at < MEMORY_MS);
    if (!list.length) return null;
    return `Results of your recent tool calls for this user (use these ids for follow-ups such as "publish it" or "book them"):\n${list.map((r) => `- ${r.name}: ${r.text}`).join('\n')}`;
}

/**
 * Where the user is: amounts in tools are US dollars, but the user thinks and
 * talks in their own currency, and designs should follow their culture.
 */
async function localeNote(userId) {
    try {
        const { COUNTRIES, cultureFor, normalise } = require('../config/regions');
        const locale = normalise((await User.findById(userId).select('locale').lean())?.locale);
        const { currency } = COUNTRIES[locale.country];
        const where = cultureFor(locale).label;
        if (currency === 'USD') return `The user is in ${where}. Amounts are in US dollars.`;
        const rate = await require('./rates').rateFor(currency);
        const r = Math.round(rate * 100) / 100;
        return [
            `The user is in ${where} and uses ${currency}. 1 USD = ${r} ${currency}.`,
            `All amounts in tool results and tool arguments are US dollars. Always show amounts to the user in ${currency} (multiply by ${r}, round sensibly, e.g. "${currency} ${Math.round(1500 * rate).toLocaleString('en-US')}" for 1500 USD).`,
            `Amounts the user types are in ${currency}: divide by ${r} before passing them to a tool (e.g. ${currency} ${Math.round(1500 * rate).toLocaleString('en-US')} -> 1500).`,
            `Designs and themes should follow ${where}'s culture and customs.`,
        ].join(' ');
    } catch { return null; }
}

async function chat(history, actor) {
    const note = memoryNote(actor.id);
    const where = await localeNote(actor.id);
    const messages = [
        { role: 'system', content: systemPrompt(actor) },
        ...(where ? [{ role: 'system', content: where }] : []),
        ...(note ? [{ role: 'system', content: note }] : []),
        ...history.slice(-MAX_HISTORY).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) })),
    ];
    const tools = toolsFor(actor.role);
    const lookups = [];
    let nudged = false;
    let preface = '';

    for (let step = 0; step < MAX_STEPS; step++) {
        const res = await complete({ messages, tools, tool_choice: 'auto', temperature: 0.2, max_tokens: 700 });
        const msg = res.choices?.[0]?.message || {};
        const calls = msg.tool_calls || [];
        if (!calls.length) {
            const text = (msg.content || '').trim();
            // The model sometimes announces a change ("I will now mark ... as done")
            // instead of calling the tool. Ask it once to make the call, so the
            // user gets the confirmation card rather than an empty promise.
            if (!nudged && step < MAX_STEPS - 1 && /\b(i will|i'll|i am going to|i'm going to|let me|i need to|i have to|i must|i should|first,? i|i can look)\b[^.]*\b(now|mark|book|send|create|add|update|cancel|accept|reject|publish|look|find|check|fetch|search|get|id)\b/i.test(text)) {
                nudged = true;
                preface = text;
                messages.push({ role: 'assistant', content: text });
                messages.push({ role: 'user', content: 'Go ahead: call the tool for that now instead of describing it.' });
                continue;
            }
            return { reply: [preface, text].filter(Boolean).join(String.fromCharCode(10, 10)) || 'Done.', lookups };
        }

        messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
        for (const call of calls) {
            const name = call.function?.name;
            let args = {};
            try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* treated as invalid below */ }

            let checked;
            try {
                checked = validate(name, args, actor.role);
            } catch (err) {
                messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: err.message }) });
                continue;
            }

            if (checked.action.mutating) {
                return {
                    reply: (msg.content || '').trim() || preface || 'Please confirm this action.',
                    pendingAction: { name, args: checked.args, summary: await humanise(checked.action.summary(checked.args), checked.args, actor) },
                    lookups,
                };
            }

            let result;
            try {
                result = await checked.action.run(checked.args, actor);
                lookups.push(name);
                remember(actor.id, name, result);
            } catch (err) {
                result = { error: err.message };
            }
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) });
        }
    }
    return { reply: 'I looked that up but could not finish in a few steps. Please ask in a more specific way.', lookups };
}

/** Runs a confirmed change. Arguments and role are checked again here. */
async function execute(name, args, actor) {
    const { action, args: clean } = validate(name, args, actor.role);
    if (!action.mutating) throw new BadRequestError('Only changes need confirming.');
    const result = await action.run(clean, actor);
    remember(actor.id, name, result);
    return result;
}

module.exports = { chat, execute, ACTIONS, actionsFor };
