const Booking = require('../models/Booking');
const Event = require('../models/Event');
const VendorProfile = require('../models/VendorProfile');
const notificationService = require('./notificationService');
const socketManager = require('./socketManager');
const User = require('../models/User');
const { sendEmail } = require('./mailService');
const { NotFoundError, ForbiddenError, ConflictError, BadRequestError } = require('../utils/AppError');
const EventPlan = require('../models/EventPlan');
const { DAY } = require('../utils/eventDates');

class BookingService {
    async createBooking(bookingData, customerId) {
        let { eventId, vendorId, serviceId, eventDetails, offerPrice, message, note, planId } = bookingData;

        // The organizer's own event this service is for; it must be theirs.
        let plan = null;
        if (planId) {
            plan = await EventPlan.findOne({ _id: planId, owner: customerId }).select('_id date endDate location eventType').lean();
            if (!plan) throw new NotFoundError('Event not found in your plans.');
        }

        // If eventId is provided, pull event details and vendorId dynamically
        if (eventId) {
            const event = await Event.findById(eventId);
            if (!event) throw new NotFoundError('Event not found.');
            if (event.hidden) throw new ForbiddenError('This listing is not available for booking.');
            vendorId = event.createdBy;
            if (!eventDetails && !plan && event.date && new Date(event.date) < new Date(Date.now() - 24 * 3600 * 1000)) {
                throw new BadRequestError('This event has already taken place, so it can no longer be booked.');
            }
            if (!eventDetails) {
                eventDetails = {
                    eventType: event.category || 'Event',
                    date: event.date || new Date(),
                    endDate: event.endDate || undefined,
                    location: event.location || 'Online',
                    message: message || note || 'Initial offer'
                };
            }
        }

        // A suspended or banned vendor cannot take new bookings.
        const vendorAccount = await User.findById(vendorId).select('status').lean();
        if (!vendorAccount || vendorAccount.status === 'banned' || vendorAccount.status === 'restricted') {
            throw new ConflictError('This vendor is not taking bookings right now.');
        }

        const noteMessage = message || note || eventDetails?.message || 'Initial offer';
        if (!eventDetails) {
            eventDetails = {
                eventType: 'Custom Service',
                date: new Date(),
                location: 'Vendor Choice',
                message: noteMessage
            };
        }

        // Check the availability calendar for every day the event covers.
        if (eventDetails && eventDetails.date) {
            const profile = await VendorProfile.findOne({ userId: vendorId });
            if (profile && profile.blockedDates && profile.blockedDates.length > 0) {
                const start = new Date(eventDetails.date);
                const end = eventDetails.endDate ? new Date(eventDetails.endDate) : start;
                const days = new Set();
                for (let t = start.getTime(); t <= end.getTime() + 1000 && days.size < 31; t += DAY) days.add(new Date(t).toDateString());
                const isBlocked = profile.blockedDates.some(bd => days.has(new Date(bd).toDateString()));
                if (isBlocked) {
                    throw new ConflictError(days.size > 1 ? 'The provider is unavailable on one of these days.' : 'The provider has marked this date as unavailable.');
                }
            }
        }

        const booking = new Booking({
            customerId,
            vendorId,
            serviceId,
            eventId,
            planId: plan?._id,
            eventDetails,
            offerPrice,
            negotiationHistory: [{
                price: offerPrice,
                message: noteMessage,
                action: 'offer',
                offeredBy: customerId
            }]
        });

        await booking.save();

        // Notify vendor via persistent notification
        await notificationService.createNotification({
            recipient: vendorId,
            title: 'New Event Offer',
            message: `You received a new booking offer of $${offerPrice}`,
            type: 'booking',
            relatedId: booking._id,
            priority: 'high'
        });

        // Emit socket event
        socketManager.emitToUser(vendorId, 'notification', {
            type: 'new-offer',
            bookingId: booking._id,
            message: `New offer of $${offerPrice}`
        });

        // Email goes out in the background. SMTP can be slow, or blocked by the
        // host, and must never hold up the response; the in-app notification
        // and live socket update above have already reached the other party.
        void (async () => {
        try {
            const vendorUser = await User.findById(vendorId);
            const customerUser = await User.findById(customerId);
            if (vendorUser) {
                await sendEmail(
                    vendorUser.email,
                    'New RFP Booking Request - SmartEvents',
                    `<h3>Hello ${vendorUser.name},</h3>
                     <p>You have received a new event RFP offer from <strong>${customerUser?.name || 'an Organizer'}</strong>.</p>
                     <p><strong>Offer Price:</strong> $${offerPrice}</p>
                     <p>Please log in to your dashboard to negotiate or accept the bid.</p>`
                );
            }
        } catch (err) {
            console.error('Mail trigger error:', err.message);
        }
        })();

        return booking;
    }

    async getMyBookings(customerId) {
        // Bookings made before the event link existed are matched to their
        // event through the plan's checklist (or the booking the plan was made from).
        const loose = await Booking.find({ customerId, planId: { $exists: false } }).select('_id').lean();
        if (loose.length) {
            const ids = new Set(loose.map((b) => String(b._id)));
            const plans = await EventPlan.find({ owner: customerId }).select('sourceBooking tasks.bookingId').lean();
            const ops = [];
            for (const p of plans) {
                const linked = [p.sourceBooking, ...(p.tasks || []).map((t) => t.bookingId)].filter(Boolean).map(String);
                for (const id of linked) {
                    if (ids.delete(id)) ops.push({ updateOne: { filter: { _id: id, planId: { $exists: false } }, update: { $set: { planId: p._id } } } });
                }
            }
            if (ops.length) await Booking.bulkWrite(ops);
        }
        return await Booking.find({ customerId })
            .populate('eventId').populate('vendorId', 'name email role trustScore').populate('serviceId', 'title price category')
            .populate('planId', 'title eventType date endDate location budget')
            .sort({ createdAt: -1 });
    }

    /** Puts one of the organizer's bookings under one of their events (or none). */
    async setBookingPlan(bookingId, customerId, planId) {
        const booking = await Booking.findById(bookingId);
        if (!booking) throw new NotFoundError('Booking not found.');
        if (String(booking.customerId) !== String(customerId)) throw new ForbiddenError('Only the organizer can file this booking.');
        if (planId) {
            const plan = await EventPlan.exists({ _id: planId, owner: customerId });
            if (!plan) throw new NotFoundError('Event not found in your plans.');
            booking.planId = planId;
        } else {
            booking.planId = undefined;
        }
        await booking.save();
        return Booking.findById(bookingId).populate('planId', 'title eventType date endDate location budget').lean();
    }

    async getOrganizerBookings(vendorId) {
        return await Booking.find({ vendorId }).populate('eventId').populate('customerId', 'name role trustScore profile.avatar profile.city').populate('serviceId', 'title price').sort({ createdAt: -1 });
    }

    async getBookingById(id, userId) {
        const booking = await Booking.findById(id).populate('eventId').populate('customerId', 'name role trustScore profile.avatar profile.city').populate('vendorId', 'name role trustScore profile.avatar profile.city').populate('serviceId', 'title price');
        if (!booking) throw new NotFoundError('Booking not found.');

        if (booking.customerId._id.toString() !== userId && booking.vendorId._id.toString() !== userId) {
            throw new ForbiddenError('Access denied to this booking.');
        }
        return booking;
    }

    /** Only the customer and the vendor of a booking may act on it. */
    assertParty(booking, userId) {
        const uid = String(userId);
        if (String(booking.customerId) !== uid && String(booking.vendorId) !== uid) {
            throw new ForbiddenError('You are not a party to this booking.');
        }
    }

    /**
     * An offer for a date that has already gone by cannot be agreed or
     * countered any more (a day of grace covers time zones); it can still be
     * declined, which closes it.
     */
    async assertDateNotPassed(booking) {
        let date = booking.eventDetails?.date;
        if (!date && booking.eventId) date = (await Event.findById(booking.eventId).select('date').lean())?.date;
        if (date && new Date(date).getTime() < Date.now() - 24 * 3600 * 1000) {
            throw new BadRequestError('The date of this event has passed, so this offer can no longer be agreed or changed. Decline it to close it.');
        }
    }

    async negotiate(bookingId, price, message, userId) {
        const booking = await Booking.findById(bookingId);
        if (!booking) throw new NotFoundError('Booking not found.');
        this.assertParty(booking, userId);

        // Only an open negotiation can be countered.
        if (!['pending', 'negotiating'].includes(booking.status)) {
            throw new ConflictError(`Cannot negotiate on a ${booking.status} booking.`);
        }
        await this.assertDateNotPassed(booking);

        booking.status = 'negotiating';
        booking.lastPrice = booking.offerPrice;
        booking.offerPrice = price;
        booking.negotiationHistory.push({
            price,
            message,
            action: 'counter',
            offeredBy: userId
        });

        try {
            await booking.save();
        } catch (err) {
            if (err.name === 'VersionError') {
                throw new ConflictError('This booking negotiation status was modified by another request. Please refresh and try again.');
            }
            throw err;
        }

        const targetId = userId === booking.customerId.toString() ? booking.vendorId : booking.customerId;

        // Notify other party
        socketManager.emitToRoom(bookingId.toString(), 'offer-countered', {
            price,
            message,
            offeredBy: userId
        });

        await notificationService.createNotification({
            recipient: targetId,
            title: 'Offer Countered',
            message: `A new counter-offer of $${price} has been submitted.`,
            type: 'booking',
            relatedId: booking._id
        });

        // Email goes out in the background. SMTP can be slow, or blocked by the
        // host, and must never hold up the response; the in-app notification
        // and live socket update above have already reached the other party.
        void (async () => {
        try {
            const targetUser = await User.findById(targetId);
            const actorUser = await User.findById(userId);
            if (targetUser) {
                await sendEmail(
                    targetUser.email,
                    'Counter-Offer Proposed - SmartEvents',
                    `<h3>Hello ${targetUser.name},</h3>
                     <p>A new counter-offer has been submitted on your booking negotiation by <strong>${actorUser?.name || 'the other party'}</strong>.</p>
                     <p><strong>Counter-Price:</strong> $${price}</p>
                     <p><strong>Note:</strong> "${message || 'No details provided'}"</p>
                     <p>Please log in to respond to this counter-offer.</p>`
                );
            }
        } catch (err) {
            console.error('Mail trigger error:', err.message);
        }
        })();

        return booking;
    }

    /**
     * Raises a dispute on a confirmed booking. The 'disputed' status and the
     * admin resolution endpoint already existed, but nothing could ever put a
     * booking into that state — this closes the loop.
     */
    async raiseDispute(bookingId, reason, userId) {
        const booking = await Booking.findById(bookingId);
        if (!booking) throw new NotFoundError('Booking not found.');

        const isParty =
            booking.customerId.toString() === userId ||
            booking.vendorId.toString() === userId;
        if (!isParty) throw new ForbiddenError('You are not a party to this booking.');

        if (!['confirmed', 'completed'].includes(booking.status)) {
            throw new ConflictError('Only a confirmed or completed booking can be disputed.');
        }

        booking.status = 'disputed';
        booking.negotiationHistory.push({
            price: booking.offerPrice,
            message: `Dispute raised: ${reason}`,
            action: 'counter',
            offeredBy: userId
        });
        await booking.save();

        const targetId = userId === booking.customerId.toString() ? booking.vendorId : booking.customerId;

        await notificationService.createNotification({
            recipient: targetId,
            title: 'Dispute Raised',
            message: `A dispute has been opened on booking #${booking._id}. An administrator will review it.`,
            type: 'booking',
            relatedId: booking._id,
            priority: 'high'
        });

        socketManager.emitToRoom(bookingId.toString(), 'dispute-raised', { bookingId, reason });

        return booking;
    }

    /**
     * Changes your own latest offer (price and note) while the other side has
     * not answered it yet. The previous price is kept on the entry.
     */
    async reviseOffer(bookingId, price, message, userId) {
        const booking = await Booking.findById(bookingId);
        if (!booking) throw new NotFoundError('Booking not found.');
        this.assertParty(booking, userId);
        if (!['pending', 'negotiating'].includes(booking.status)) {
            throw new ConflictError(`Cannot change an offer on a ${booking.status} booking.`);
        }
        const last = booking.negotiationHistory[booking.negotiationHistory.length - 1];
        if (!last || String(last.offeredBy) !== String(userId)) {
            throw new ConflictError('You can only change your own latest offer, before the other side answers it.');
        }
        await this.assertDateNotPassed(booking);
        if (last.previousPrice === undefined) last.previousPrice = last.price;
        last.price = price;
        if (message !== undefined) last.message = message;
        last.editedAt = new Date();
        booking.offerPrice = price;
        try {
            await booking.save();
        } catch (err) {
            if (err.name === 'VersionError') {
                throw new ConflictError('The other side just answered this offer. Refresh to see their reply.');
            }
            throw err;
        }
        socketManager.emitToRoom(bookingId.toString(), 'offer-revised', { bookingId, price, actorId: userId });
        const targetId = String(userId) === String(booking.customerId) ? booking.vendorId : booking.customerId;
        await notificationService.createNotification({
            recipient: targetId,
            title: 'Offer changed',
            message: `The offer on your booking was changed to $${price}.`,
            type: 'booking',
            relatedId: booking._id
        }).catch(() => {});
        return booking;
    }

    /** A chat message between the two parties; allowed at any stage. */
    async addChatMessage(bookingId, text, userId) {
        const clean = String(text || '').trim();
        if (!clean) throw new BadRequestError('Write a message first.');
        if (clean.length > 1000) throw new BadRequestError('Messages are limited to 1000 characters.');
        const booking = await Booking.findById(bookingId).select('customerId vendorId');
        if (!booking) throw new NotFoundError('Booking not found.');
        this.assertParty(booking, userId);
        const message = { _id: new (require('mongoose').Types.ObjectId)(), author: userId, text: clean, createdAt: new Date() };
        await Booking.updateOne({ _id: bookingId }, { $push: { chatMessages: { $each: [message], $slice: -500 } } });
        socketManager.emitToRoom(bookingId.toString(), 'negotiation-message', { bookingId, actorId: userId, message });
        const targetId = String(userId) === String(booking.customerId) ? booking.vendorId : booking.customerId;
        await notificationService.createNotification({
            recipient: targetId,
            title: 'New message',
            message: clean.slice(0, 120),
            type: 'booking',
            relatedId: booking._id
        }).catch(() => {});
        return message;
    }

    async updateStatus(bookingId, status, userId) {
        const booking = await Booking.findById(bookingId);
        if (!booking) throw new NotFoundError('Booking not found.');
        this.assertParty(booking, userId);

        // Valid transitions. Previously any signed-in user could move any
        // booking to any state, including re-opening finished ones.
        const open = ['pending', 'negotiating'];
        const allowedFrom = {
            confirmed: open,
            rejected: open,
            cancelled: [...open, 'confirmed'],
            completed: ['confirmed'],
            no_show: ['confirmed'],
        };
        if (!allowedFrom[status] || !allowedFrom[status].includes(booking.status)) {
            throw new ConflictError(`A ${booking.status} booking cannot be changed to ${status}.`);
        }
        if (status === 'confirmed') {
            // You may accept the other party's offer, never your own.
            const last = booking.negotiationHistory[booking.negotiationHistory.length - 1];
            if (last?.offeredBy && String(last.offeredBy) === String(userId)) {
                throw new ConflictError('You cannot accept your own offer. Wait for the other party to respond.');
            }
            await this.assertDateNotPassed(booking);
        }
        // Only the customer confirms delivery or reports a no-show.
        if ((status === 'completed' || status === 'no_show') && String(booking.customerId) !== String(userId)) {
            throw new ForbiddenError('Only the customer can mark a booking as completed or no-show.');
        }
        // Delivery (or a no-show) can only be reported once the event has begun;
        // marking it earlier would release the escrow before anything happened.
        if (status === 'completed' || status === 'no_show') {
            let date = booking.eventDetails?.date;
            if (!date && booking.eventId) date = (await Event.findById(booking.eventId).select('date').lean())?.date;
            if (date && new Date(date).getTime() > Date.now() + 24 * 3600 * 1000) {
                throw new BadRequestError(`This event is on ${new Date(date).toDateString()}. You can mark it ${status === 'completed' ? 'delivered' : 'as a no-show'} once it has taken place.`);
            }
        }

        if (status === 'confirmed') {
            booking.status = 'confirmed';
            // Escrow: the agreed price is held from the moment both sides agree.
            booking.escrow = { status: 'held', amount: booking.offerPrice, heldAt: new Date() };
            socketManager.emitToRoom(bookingId.toString(), 'offer-accepted', { bookingId, actorId: userId });
        } else if (status === 'rejected') {
            booking.status = 'rejected';
            socketManager.emitToRoom(bookingId.toString(), 'offer-rejected', { bookingId, actorId: userId });
        } else if (status === 'cancelled') {
            booking.status = 'cancelled';
            booking.cancelledBy = userId;
        } else if (status === 'completed') {
            booking.status = 'completed';
        } else if (status === 'no_show') {
            booking.status = 'no_show';
        }

        // Settle escrow: delivery releases the funds, a cancellation or
        // no-show returns them to the customer.
        if (booking.escrow?.status === 'held') {
            if (status === 'completed') {
                booking.escrow.status = 'released';
                booking.escrow.settledAt = new Date();
            } else if (status === 'cancelled' || status === 'no_show') {
                booking.escrow.status = 'refunded';
                booking.escrow.settledAt = new Date();
            }
        }

        try {
            await booking.save();
        } catch (err) {
            if (err.name === 'VersionError') {
                throw new ConflictError('This booking status was updated by another process. Please refresh.');
            }
            throw err;
        }

        // Recalculate Trust Score for the provider if status changed
        if (['completed', 'cancelled', 'no_show'].includes(status)) {
            const { recalculateTrustScore } = require('./trustScoreService');
            await recalculateTrustScore(booking.vendorId);
        }

        const targetId = userId === booking.customerId.toString() ? booking.vendorId : booking.customerId;
        await notificationService.createNotification({
            recipient: targetId,
            title: `Booking ${status.toUpperCase()}`,
            message: `The booking has been ${status}.`,
            type: 'booking',
            relatedId: booking._id
        });

        // Email goes out in the background. SMTP can be slow, or blocked by the
        // host, and must never hold up the response; the in-app notification
        // and live socket update above have already reached the other party.
        void (async () => {
        try {
            const targetUser = await User.findById(targetId);
            const actorUser = await User.findById(userId);
            if (targetUser) {
                await sendEmail(
                    targetUser.email,
                    `Booking Status Updated: ${status.toUpperCase()} - SmartEvents`,
                    `<h3>Hello ${targetUser.name},</h3>
                     <p>The booking status has been updated to <strong>${status.toUpperCase()}</strong> by <strong>${actorUser?.name || 'the other party'}</strong>.</p>
                     <p><strong>Booking Reference:</strong> #${booking._id}</p>
                     <p><strong>Agreed Escrow Price:</strong> $${booking.offerPrice}</p>
                     <p>Please log in to your dashboard to review details.</p>`
                );
            }
        } catch (err) {
            console.error('Mail trigger error:', err.message);
        }
        })();

        return booking;
    }
}

module.exports = new BookingService();
