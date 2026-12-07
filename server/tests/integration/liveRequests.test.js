const { api, makeUser, auth } = require('../helpers');
const VendorProfile = require('../../models/VendorProfile');
const Booking = require('../../models/Booking');
const LiveRequest = require('../../models/LiveRequest');

// Lahore city centre, a place ~7 km away (Model Town) and Karachi (~1000 km).
const LAHORE = { lat: 31.5204, lng: 74.3587, label: 'Lahore' };
const MODEL_TOWN = { lat: 31.4834, lng: 74.3243, label: 'Model Town' };
const KARACHI = { lat: 24.8607, lng: 67.0011, label: 'Karachi' };
const future = () => new Date(Date.now() + 20 * 86400000).toISOString();

async function vendorAt(place, { category = 'catering', radius = 25 } = {}) {
    const v = await makeUser('provider');
    await VendorProfile.updateOne({ userId: v.id }, { category, businessName: `Vendor ${place.label}` });
    const res = await api().put('/api/v1/live-requests/location').set(auth(v.token)).send({ ...place, serviceRadiusKm: radius });
    expect(res.status).toBe(200);
    return v;
}

const ask = (org, body = {}) => api().post('/api/v1/live-requests').set(auth(org.token)).send({
    category: 'catering', eventType: 'Walima', date: future(), guests: 200, budget: 300000, radiusKm: 15, location: LAHORE, ...body,
});

describe('Live requests (nearby vendors answer an organizer, like inDrive)', () => {
    test('only vendors of that kind, nearby and travelling that far, are reached', async () => {
        const near = await vendorAt(MODEL_TOWN);
        await vendorAt(KARACHI); // too far
        await vendorAt(MODEL_TOWN, { category: 'music' }); // wrong kind
        await vendorAt(MODEL_TOWN, { radius: 3 }); // does not travel 7 km
        const org = await makeUser('customer');

        const res = await ask(org);
        expect(res.status).toBe(201);
        expect(res.body.data.vendorsNotified).toBe(1);

        const seen = await api().get('/api/v1/live-requests/nearby').set(auth(near.token));
        expect(seen.status).toBe(200);
        expect(seen.body.data.requests).toHaveLength(1);
        const r = seen.body.data.requests[0];
        expect(r.distanceKm).toBeGreaterThan(3);
        expect(r.distanceKm).toBeLessThan(10);
        expect(r.placeLabel).toBe('Lahore');
        expect(JSON.stringify(seen.body)).not.toContain('74.3587'); // no exact position
    });

    test('vendors offer (or change their price), the organizer accepts one, and it becomes a confirmed booking', async () => {
        const a = await vendorAt(MODEL_TOWN);
        const b = await vendorAt(MODEL_TOWN);
        const org = await makeUser('customer');
        const id = (await ask(org)).body.data.request.id;

        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(a.token)).send({ price: 320000 })).status).toBe(200);
        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(a.token)).send({ price: 290000, message: 'Includes dessert' })).status).toBe(200);
        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(b.token)).send({ price: 300000 })).status).toBe(200);

        const mine = await api().get('/api/v1/live-requests/mine').set(auth(org.token));
        const offers = mine.body.data[0].offers;
        expect(offers.map((o) => o.price)).toEqual([290000, 300000]); // cheapest first, one per vendor
        expect(offers[0].message).toBe('Includes dessert');

        const acc = await api().post(`/api/v1/live-requests/${id}/accept/${offers[0].id}`).set(auth(org.token));
        expect(acc.status).toBe(200);
        const booking = await Booking.findById(acc.body.data.bookingId);
        expect(booking.status).toBe('confirmed');
        expect(booking.offerPrice).toBe(290000);
        expect(booking.escrow.status).toBe('held');
        expect(String(booking.vendorId)).toBe(String(a.id));

        const after = await LiveRequest.findById(id);
        expect(after.status).toBe('booked');
        expect(after.offers.map((o) => o.status).sort()).toEqual(['accepted', 'declined']);
        // Closed requests take no more offers or acceptances.
        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(b.token)).send({ price: 1 })).status).toBe(409);
        expect((await api().post(`/api/v1/live-requests/${id}/accept/${offers[1].id}`).set(auth(org.token))).status).toBe(409);
    });

    test('refuses vendors outside the area, other organizers, and bad input', async () => {
        const far = await vendorAt(KARACHI);
        const near = await vendorAt(MODEL_TOWN);
        const org = await makeUser('customer');
        const other = await makeUser('customer');
        const id = (await ask(org)).body.data.request.id;

        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(far.token)).send({ price: 100 })).status).toBe(403);
        const offer = await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(near.token)).send({ price: 250000 });
        expect((await api().post(`/api/v1/live-requests/${id}/accept/${offer.body.data.id}`).set(auth(other.token))).status).toBe(403);
        expect((await api().post(`/api/v1/live-requests/${id}/cancel`).set(auth(other.token))).status).toBe(403);

        const bad = await ask(org, { budget: 0, radiusKm: 500 });
        expect(bad.status).toBe(400);
        expect(bad.body.errors.map((e) => e.message)).toEqual(expect.arrayContaining(['Your price must be more than 0', 'Distance must be 1 to 100 km']));
        expect((await ask(org, { date: '2020-01-01' })).status).toBe(400);
        expect((await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(near.token)).send({ price: -5 })).status).toBe(400);
    });

    test('a withdrawn offer disappears, a cancelled request closes, and roles are enforced', async () => {
        const v = await vendorAt(MODEL_TOWN);
        const org = await makeUser('customer');
        const id = (await ask(org)).body.data.request.id;
        await api().put(`/api/v1/live-requests/${id}/offer`).set(auth(v.token)).send({ price: 280000 });
        expect((await api().delete(`/api/v1/live-requests/${id}/offer`).set(auth(v.token))).status).toBe(200);
        expect((await api().get('/api/v1/live-requests/mine').set(auth(org.token))).body.data[0].offers).toHaveLength(0);

        expect((await api().post(`/api/v1/live-requests/${id}/cancel`).set(auth(org.token))).status).toBe(200);
        expect((await api().get('/api/v1/live-requests/nearby').set(auth(v.token))).body.data.requests).toHaveLength(0);

        expect((await ask(v)).status).toBe(403); // vendors cannot post requests
        expect((await api().get('/api/v1/live-requests/nearby').set(auth(org.token))).status).toBe(403);
        expect((await api().get('/api/v1/live-requests/places').set(auth(org.token))).body.data.length).toBeGreaterThan(10);
    });

    test('a vendor without a location is asked to set one', async () => {
        const v = await makeUser('provider');
        const res = await api().get('/api/v1/live-requests/nearby').set(auth(v.token));
        expect(res.body.data.needsLocation).toBe(true);
    });
});
