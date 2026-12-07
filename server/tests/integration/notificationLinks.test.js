// Every notification opens what it is about: each one carries the website path
// of its source (the app maps the same paths to its own screens).
const { api, makeUser, makeEvent, auth } = require('../helpers');
const Notification = require('../../models/Notification');
const VendorProfile = require('../../models/VendorProfile');
const Booking = require('../../models/Booking');

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const as = (u) => auth(u.token);
const latestFor = async (user) => (await api().get('/api/v1/notifications').set(as(user))).body.data[0];

async function vendorNearLahore() {
    const vendor = await makeUser('provider');
    await VendorProfile.findOneAndUpdate({ userId: vendor.id }, { businessName: 'Ravi Caterers', category: 'catering', location: 'Lahore' }, { upsert: true });
    await api().put('/api/v1/live-requests/location').set(as(vendor)).send({ lat: 31.4834, lng: 74.3243, label: 'Model Town', serviceRadiusKm: 30 });
    return vendor;
}

describe('Notifications open their source', () => {
    test('an offer, a counter-offer and a chat message open the booking', async () => {
        const org = await makeUser('customer');
        const vendor = await makeUser('provider');
        const event = await makeEvent(vendor.id);
        const id = (await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400 })).body.data._id;
        expect((await latestFor(vendor)).link).toBe(`/negotiate/${id}`);

        await api().post(`/api/v1/bookings/${id}/negotiate`).set(as(vendor)).send({ price: 450 });
        expect((await latestFor(org)).link).toBe(`/negotiate/${id}`);

        await api().post(`/api/v1/bookings/${id}/messages`).set(as(vendor)).send({ text: 'Hello' });
        const n = await latestFor(org);
        expect(n.title).toBe('New message');
        expect(n.link).toBe(`/negotiate/${id}`);
    });

    test('live requests open Live requests, and an accepted offer opens the new booking', async () => {
        const org = await makeUser('customer');
        const vendor = await vendorNearLahore();
        const id = (await api().post('/api/v1/live-requests').set(as(org)).send({
            category: 'catering', eventType: 'Mehndi', date: inDays(15), budget: 700, radiusKm: 20,
            location: { lat: 31.47, lng: 74.33, label: 'Johar Town' },
        })).body.data.request.id;
        await new Promise((r) => setTimeout(r, 300)); // notifications to vendors are sent in the background
        expect((await latestFor(vendor)).link).toBe('/live-requests');

        await api().put(`/api/v1/live-requests/${id}/offer`).set(as(vendor)).send({ price: 650 });
        await new Promise((r) => setTimeout(r, 300));
        expect((await latestFor(org)).link).toBe('/live-requests');

        const mine = (await api().get('/api/v1/live-requests/mine').set(as(org))).body.data;
        const offer = (mine.requests || mine).find((r) => String(r.id) === String(id)).offers[0];
        await api().post(`/api/v1/live-requests/${id}/accept/${offer.id}`).set(as(org));
        await new Promise((r) => setTimeout(r, 300));
        const booking = await Booking.findOne({ customerId: org.id, vendorId: vendor.id });
        const n = await latestFor(vendor);
        expect(n.title).toBe('Your offer was accepted');
        expect(n.link).toBe(`/negotiate/${booking._id}`);
    });

    test('a ticket opens My tickets', async () => {
        const org = await makeUser('customer');
        const vendor = await makeUser('provider');
        const event = await makeEvent(vendor.id);
        await api().post('/api/v1/tickets/purchase').set(as(org)).send({ eventId: event._id });
        expect((await latestFor(org)).link).toBe('/tickets');
    });

    test('a design message opens the booking on its Design Studio tab', async () => {
        const org = await makeUser('customer');
        const vendor = await makeUser('provider');
        const event = await makeEvent(vendor.id);
        const id = (await api().post('/api/v1/bookings').set(as(org)).send({ eventId: event._id, offerPrice: 400 })).body.data._id;
        const sent = await api().post(`/api/v1/bookings/${id}/design/messages`).set(as(org)).send({ text: 'Gold and white please' });
        expect(sent.status).toBeLessThan(300);
        const n = await latestFor(vendor);
        expect(n.title).toBe('New design message');
        expect(n.link).toBe(`/negotiate/${id}?view=design`);
    });

    test('older notifications without a link get one when listed, and it is saved', async () => {
        const org = await makeUser('customer');
        const vendor = await makeUser('provider');
        const event = await makeEvent(vendor.id);
        const booking = await Booking.create({ customerId: org.id, vendorId: vendor.id, eventId: event._id, offerPrice: 400, status: 'pending', eventDetails: { eventType: 'Wedding', date: new Date(Date.now() + 20 * 86400000), location: 'Lahore' } });
        const old = await Notification.create({ recipient: org.id, title: 'Offer Countered', message: 'x', type: 'booking', relatedId: booking._id });
        await Notification.create({ recipient: org.id, title: 'About an event', message: 'x', type: 'system', relatedId: event._id });
        await Notification.create({ recipient: vendor.id, title: 'Moderation notice', message: 'x', type: 'system', relatedId: event._id });
        await Notification.create({ recipient: org.id, title: 'Announcement', message: 'x', type: 'system' });

        const list = (await api().get('/api/v1/notifications').set(as(org))).body.data;
        const by = (t) => list.find((n) => n.title === t);
        expect(by('Offer Countered').link).toBe(`/negotiate/${booking._id}`);
        expect(by('About an event').link).toBe(`/events/${event._id}`);
        expect(by('Announcement').link).toBe('');
        expect((await Notification.findById(old._id)).link).toBe(`/negotiate/${booking._id}`);

        // The vendor who owns the event opens their own events list instead.
        expect((await latestFor(vendor)).link).toBe('/my-events');
    });

    test('nobody gets a link to something that is not theirs to open', async () => {
        const org = await makeUser('customer');
        await Notification.create({ recipient: org.id, title: 'Odd', message: 'x', type: 'info', relatedId: '0123456789abcdef01234567' });
        expect((await latestFor(org)).link).toBe('');
    });
});
