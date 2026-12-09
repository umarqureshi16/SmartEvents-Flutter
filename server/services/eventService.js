const Event = require('../models/Event');
const { generateUserEmbeddings } = require('./aiService');
const { NotFoundError, ForbiddenError, ConflictError } = require('../utils/AppError');
const { escapeRegex } = require('../utils/regex');

class EventService {
    async getAllEvents(filters) {
        const { page = 1, limit = 12, category, status, date, minPrice, maxPrice, location, search, sortBy, includePast } = filters;
        const query = {};
        const and = [];

        if (category) query.category = category;
        if (status) query.status = status;
        if (date) {
            const start = new Date(date);
            start.setHours(0, 0, 0, 0);
            const end = new Date(date);
            end.setHours(23, 59, 59, 999);
            query.date = { $gte: start, $lte: end };
        } else if (String(includePast) !== 'true') {
            // Events whose date has passed can no longer be booked, so the
            // marketplace leaves them out (a day of grace covers time zones).
            and.push({ $or: [{ date: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } }, { date: null }] });
        }

        if (location) query.location = { $regex: escapeRegex(location), $options: 'i' };

        if (minPrice || maxPrice) {
            query.price = {};
            if (minPrice) query.price.$gte = Number(minPrice);
            if (maxPrice) query.price.$lte = Number(maxPrice);
        }

        if (search) {
            // The search box promises title, description or venue.
            const term = escapeRegex(search);
            and.push({ $or: [
                { title: { $regex: term, $options: 'i' } },
                { description: { $regex: term, $options: 'i' } },
                { location: { $regex: term, $options: 'i' } },
            ] });
        }
        if (and.length) query.$and = and;

        // Events of blocked or suspended vendors stay in the database (their
        // bookings and reviews remain) but are not offered to the public.
        const blocked = await require('../models/User').find({ status: { $in: ['banned', 'restricted'] } }).distinct('_id');
        if (blocked.length) query.createdBy = { $nin: blocked };

        let sortOptions = { createdAt: -1 };
        if (sortBy === 'price_asc') sortOptions = { price: 1 };
        if (sortBy === 'price_desc') sortOptions = { price: -1 };
        if (sortBy === 'date') sortOptions = { date: 1 };

        const skip = (Number(page) - 1) * Number(limit);

        const [events, total] = await Promise.all([
            Event.find(query)
                .populate('createdBy', 'name')
                .skip(skip)
                .limit(Number(limit))
                .sort(sortOptions),
            Event.countDocuments(query)
        ]);

        return {
            events,
            meta: {
                total,
                page: Number(page),
                limit: Number(limit),
                totalPages: Math.ceil(total / Number(limit))
            }
        };
    }

    async getEventById(id) {
        const event = await Event.findById(id).populate('createdBy', 'name email trustScore');
        if (!event) throw new NotFoundError('Event not found.');
        return event;
    }

    async createEvent(eventData, userId) {
        const event = new Event({
            ...eventData,
            createdBy: userId
        });
        return await event.save();
    }

    async updateEvent(id, updateData, userId) {
        const event = await Event.findById(id);
        if (!event) throw new NotFoundError('Event not found.');

        // Ensure user is the owner or admin
        if (event.createdBy.toString() !== userId) {
            throw new ForbiddenError('Access denied. You do not own this event.');
        }

        // Whitelist editable fields. Assigning the raw body let an owner rewrite
        // createdBy (transferring or stealing events) and any other schema path.
        const editable = ['title', 'price', 'description', 'category', 'date', 'endDate', 'status', 'capacity', 'location', 'image'];
        for (const key of editable) {
            if (updateData[key] !== undefined) event[key] = updateData[key];
        }
        return await event.save();
    }

    async deleteEvent(id, userId, role) {
        const event = await Event.findById(id);
        if (!event) throw new NotFoundError('Event not found.');

        if (!['admin', 'superadmin'].includes(role) && event.createdBy.toString() !== userId) {
            throw new ForbiddenError('Access denied. Insufficient permissions.');
        }

        // Deleting an event with live bookings would orphan them (and any
        // funds held in escrow), so require them to be settled first.
        const Booking = require('../models/Booking');
        const live = await Booking.countDocuments({
            eventId: id,
            $or: [{ status: { $in: ['pending', 'negotiating', 'confirmed', 'disputed'] } }, { 'escrow.status': 'held' }]
        });
        if (live > 0) {
            throw new ConflictError(`This event has ${live} active booking(s). Cancel or complete them before deleting the event.`);
        }

        return await Event.findByIdAndDelete(id);
    }

    async getOrganizerEvents(organizerId) {
        return await Event.find({ createdBy: organizerId }).setOptions({ withHidden: true }).sort({ createdAt: -1 });
    }
}

module.exports = new EventService();
