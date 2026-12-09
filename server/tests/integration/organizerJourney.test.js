// Everything an organizer (customer) does on the website, end to end, sent the
// way the website's pages send it. The language model is offline here, so the
// planner and assistant use their built-in fallbacks.
jest.mock('../../services/groqClient', () => ({
    ...jest.requireActual('../../services/groqClient'),
    complete: jest.fn(async () => { throw new Error('AI offline in tests'); }),
}));

const { api, makeUser, makeEvent, auth } = require('../helpers');
const VendorProfile = require('../../models/VendorProfile');
const Service = require('../../models/Service');
const Booking = require('../../models/Booking');

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** An organizer, a catering vendor in Lahore with one package, and an event of theirs. */
async function world() {
    const org = await makeUser('customer', { name: 'Hina Organizer' });
    const vendor = await makeUser('provider', { name: 'Ravi Caterers' });
    const profile = await VendorProfile.findOneAndUpdate(
        { userId: vendor.id },
        { businessName: 'Ravi Caterers', category: 'catering', location: 'Lahore' },
        { upsert: true, new: true },
    );
    await api().put('/api/v1/live-requests/location').set(auth(vendor.token))
        .send({ lat: 31.4834, lng: 74.3243, label: 'Model Town', serviceRadiusKm: 30 });
    const service = await Service.create({
        vendorId: profile._id, title: 'Wedding dinner for 200', price: 900,
        description: 'Full dinner service', eventType: 'wedding', category: 'catering',
    });
    const event = await makeEvent(vendor.id, { title: 'Food festival', price: 500 });
    return { org, vendor, profile, service, event };
}

const as = (u) => auth(u.token);

describe('Organizer journey: browsing and following', () => {
    test('browses events and vendors, and opens an event and a vendor profile', async () => {
        const { org, vendor, event } = await world();
        const events = await api().get('/api/v1/events?page=1&limit=12').set(as(org));
        expect(events.status).toBe(200);
        expect(events.body.events.map((e) => String(e._id))).toContain(String(event._id));

        const vendors = await api().get('/api/v1/vendor/list?page=1&limit=12').set(as(org));
        expect(vendors.status).toBe(200);
        expect(vendors.body.data.some((v) => String(v.userId?._id || v.userId) === String(vendor.id))).toBe(true);

        expect((await api().get(`/api/v1/events/${event._id}`).set(as(org))).status).toBe(200);
        const profile = await api().get(`/api/v1/vendor/profile/${vendor.id}`).set(as(org));
        expect(profile.status).toBe(200);
        expect(profile.body.services).toHaveLength(1);
        expect((await api().get(`/api/v1/vendor/profile/${vendor.id}/trust`).set(as(org))).status).toBe(200);
    });

    test('follows a vendor, sees it in Following, then unfollows', async () => {
        const { org, vendor } = await world();
        expect((await api().post('/api/v1/auth/favorites').set(as(org)).send({ vendorId: vendor.id })).status).toBeLessThan(300);
        const list = await api().get('/api/v1/auth/favorites').set(as(org));
        expect(JSON.stringify(list.body)).toContain(String(vendor.id));
        expect((await api().delete(`/api/v1/auth/favorites/${vendor.id}`).set(as(org))).status).toBeLessThan(300);
        const after = await api().get('/api/v1/auth/favorites').set(as(org));
        expect(JSON.stringify(after.body)).not.toContain(String(vendor.id));
    });
});

describe('Organizer journey: offers and negotiation', () => {
    test('offers on an event, the vendor counters, the organizer chats and accepts', async () => {
        const { org, vendor, event } = await world();
        const made = await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400, message: 'Interested' });
        expect(made.status).toBe(201);
        const id = made.body.data._id;

        expect((await api().post(`/api/v1/bookings/${id}/negotiate`).set(as(vendor)).send({ price: 450, message: 'Meet in the middle' })).status).toBe(200);
        expect((await api().post(`/api/v1/bookings/${id}/messages`).set(as(org)).send({ text: 'Deal, thanks' })).status).toBeLessThan(300);
        expect((await api().put(`/api/v1/bookings/${id}/accept`).set(as(org))).status).toBe(200);

        const b = await api().get(`/api/v1/bookings/${id}`).set(as(org));
        expect(b.body.data.status).toBe('confirmed');
        expect(b.body.data.offerPrice).toBe(450);
    });

    test('offers on a vendor package, changes the offer, then cancels it', async () => {
        const { org, vendor, service } = await world();
        const made = await api().post('/api/v1/bookings').set(as(org)).send({
            vendorId: vendor.id, serviceId: service._id, offerPrice: 800,
            eventDetails: { eventType: 'Wedding', date: inDays(25), location: 'Lahore' },
        });
        expect(made.status).toBe(201);
        const id = made.body.data._id;
        expect((await api().put(`/api/v1/bookings/${id}/offer`).set(as(org)).send({ price: 820 })).status).toBe(200);
        expect((await api().put(`/api/v1/bookings/${id}/cancel`).set(as(org))).status).toBe(200);
        expect((await Booking.findById(id)).status).toBe('cancelled');
    });

    test('My bookings lists every booking the organizer made', async () => {
        const { org, vendor, service, event } = await world();
        await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400 });
        await api().post('/api/v1/bookings').set(as(org)).send({
            vendorId: vendor.id, serviceId: service._id, offerPrice: 800,
            eventDetails: { eventType: 'Wedding', date: inDays(25), location: 'Lahore' },
        });
        const my = await api().get('/api/v1/bookings/my').set(as(org));
        expect(my.status).toBe(200);
        expect(my.body.data).toHaveLength(2);
    });
});

describe('Organizer journey: live requests', () => {
    test('posts a request, a nearby vendor offers, the organizer accepts and it is booked', async () => {
        const { org, vendor } = await world();
        const posted = await api().post('/api/v1/live-requests').set(as(org)).send({
            category: 'catering', eventType: 'Mehndi', date: inDays(15), guests: 150, budget: 700, radiusKm: 20,
            location: { lat: 31.47, lng: 74.33, label: 'Johar Town' },
        });
        expect(posted.status).toBe(201);
        expect(posted.body.data.vendorsNotified).toBe(1);
        const id = posted.body.data.request.id;

        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(as(vendor)).send({ price: 650, message: 'Can do it' })).status).toBe(200);
        const mine = await api().get('/api/v1/live-requests/mine').set(as(org));
        const request = (mine.body.data.requests || mine.body.data).find((r) => String(r.id) === String(id));
        const offer = request.offers[0];
        expect(offer.price).toBe(650);

        const accepted = await api().post(`/api/v1/live-requests/${id}/accept/${offer.id}`).set(as(org));
        expect(accepted.status).toBe(200);
        expect(await Booking.countDocuments({ customerId: org.id, vendorId: vendor.id, status: 'confirmed' })).toBe(1);
    });
});

describe('Organizer journey: planning', () => {
    test('creates a plan, ticks a task, changes the dates and files a booking under it', async () => {
        const { org, event } = await world();
        const created = await api().post('/api/v1/plans').set(as(org))
            .send({ title: 'Sister wedding', eventType: 'Wedding', date: inDays(40), days: 2, location: 'Lahore', budget: 5000 });
        expect(created.status).toBe(201);
        const plan = created.body.data;
        expect(plan.tasks.length).toBeGreaterThanOrEqual(3);

        const ticked = await api().patch(`/api/v1/plans/${plan._id}/tasks/${plan.tasks[0]._id}`).set(as(org)).send({ status: 'done' });
        expect(ticked.status).toBe(200);
        const moved = await api().put(`/api/v1/plans/${plan._id}`).set(as(org)).send({ date: inDays(41), days: 3 });
        expect(moved.status).toBe(200);
        expect(moved.body.data.date.slice(0, 10)).toBe(inDays(41));

        const booking = (await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400 })).body.data;
        expect((await api().put(`/api/v1/bookings/${booking._id}/plan`).set(as(org)).send({ planId: plan._id })).status).toBe(200);
        expect(String((await Booking.findById(booking._id)).planId)).toBe(String(plan._id));
    });

    test('lists packages for a plan and books one from it', async () => {
        const { org, service } = await world();
        const plan = (await api().post('/api/v1/plans').set(as(org)).send({ title: 'Walima', eventType: 'Wedding', date: inDays(60) })).body.data;
        const pk = await api().get(`/api/v1/plans/packages?category=catering`).set(as(org));
        expect(pk.status).toBe(200);
        const booked = await api().post('/api/v1/plans/book-package').set(as(org)).send({ serviceId: service._id, planId: plan._id });
        expect(booked.status).toBeLessThan(300);
        expect(await Booking.countDocuments({ customerId: org.id, serviceId: service._id, planId: plan._id })).toBe(1);
    });

    test('the AI budget planner picks a package that fits, and books the bundle as a new plan', async () => {
        const { org, service } = await world();
        const planned = await api().post('/api/v1/plans/budget').set(as(org)).send({ budget: 3000, eventType: 'Wedding', city: 'Lahore' });
        expect(planned.status).toBe(200);
        const picks = planned.body.data.items.map((i) => i.package?._id).filter(Boolean);
        expect(picks.map(String)).toContain(String(service._id));

        const booked = await api().post('/api/v1/plans/budget/book').set(as(org))
            .send({ serviceIds: picks, title: 'Budget wedding', eventType: 'Wedding', date: inDays(50), days: 1, city: 'Lahore' });
        expect(booked.status).toBe(201);
        expect(booked.body.data.sent.length).toBe(picks.length);
        expect(booked.body.data.failed).toHaveLength(0);
        expect(booked.body.data.planId).toBeTruthy();
    });

    test('the budget analyzer answers even with the AI offline', async () => {
        const { org } = await world();
        const res = await api().post('/api/v1/ai/budget/analyze').set(as(org))
            .send({ totalBudget: 5000, services: ['Venue: USD 2000', 'Catering: USD 1500'] });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
    });
});

describe('Organizer journey: tickets, reviews and disputes', () => {
    test('buys a ticket and sees it in My tickets', async () => {
        const { org, event } = await world();
        const bought = await api().post('/api/v1/tickets/purchase').set(as(org)).send({ eventId: event._id, ticketType: 'General' });
        expect(bought.status).toBeLessThan(300);
        const my = await api().get('/api/v1/tickets/my').set(as(org));
        expect(my.body.data).toHaveLength(1);
        expect(String(my.body.data[0].event?._id)).toBe(String(event._id));
        expect(my.body.data[0].qrCode).toBeTruthy();
    });

    test('completes a confirmed booking and reviews the event', async () => {
        const { org, vendor, event } = await world();
        const id = (await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 450 })).body.data._id;
        await api().put(`/api/v1/bookings/${id}/accept`).set(as(vendor));
        await require('../../models/Booking').updateOne({ _id: id }, { 'eventDetails.date': new Date(Date.now() - 86400000) }); // the event has happened
        expect((await api().put(`/api/v1/bookings/${id}/complete`).set(as(org))).status).toBe(200);
        const review = await api().post('/api/v1/reviews').set(as(org)).send({ eventId: event._id, rating: 5, comment: 'Great food and service' });
        expect(review.status).toBeLessThan(300);
        const list = await api().get(`/api/v1/reviews/event/${event._id}`);
        expect(JSON.stringify(list.body)).toContain('Great food and service');
    });

    test('opens a dispute on a confirmed booking', async () => {
        const { org, vendor, service } = await world();
        const id = (await api().post('/api/v1/bookings').set(as(org)).send({
            vendorId: vendor.id, serviceId: service._id, offerPrice: 850,
            eventDetails: { eventType: 'Wedding', date: inDays(30), location: 'Lahore' },
        })).body.data._id;
        expect((await api().put(`/api/v1/bookings/${id}/accept`).set(as(vendor))).status).toBe(200);
        const res = await api().post(`/api/v1/bookings/${id}/dispute`).set(as(org)).send({ reason: 'The vendor changed the menu without asking' });
        expect(res.status).toBe(200);
        expect((await Booking.findById(id)).status).toBe('disputed');
    });
});

describe('Organizer journey: account', () => {
    test('changes the name, the region (prices follow) and the organizer profile', async () => {
        const { org } = await world();
        expect((await api().put('/api/v1/auth/profile').set(as(org)).send({ name: 'Hina K Organizer' })).status).toBe(200);
        expect((await api().put('/api/v1/locale/me').set(as(org)).send({ country: 'GB', region: null })).status).toBe(200);
        expect((await api().put('/api/v1/organizers/me').set(as(org)).send({ city: 'Lahore', bio: 'I plan family events' })).status).toBe(200);

        const me = await api().get('/api/v1/auth/me').set(as(org));
        expect(me.body.user.name).toBe('Hina K Organizer');
        expect(me.body.user.locale.country).toBe('GB');
        const profile = await api().get('/api/v1/organizers/me').set(as(org));
        expect(JSON.stringify(profile.body)).toContain('I plan family events');
    });

    test('gets a notification when a vendor answers an offer', async () => {
        const { org, vendor, event } = await world();
        const id = (await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400 })).body.data._id;
        await api().post(`/api/v1/bookings/${id}/negotiate`).set(as(vendor)).send({ price: 450 });
        const n = await api().get('/api/v1/notifications').set(as(org));
        expect(n.status).toBe(200);
        expect(n.body.data.length).toBeGreaterThan(0);
    });
});
