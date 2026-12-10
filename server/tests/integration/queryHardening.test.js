// Request values reach the database only as real ids or known values.
const mongoose = require('mongoose');
const { api, makeUser, auth } = require('../helpers');
const { asObjectId } = require('../../utils/ids');
const User = require('../../models/User');
const VendorDesign = require('../../models/VendorDesign');

describe('asObjectId', () => {
    test('accepts a 24-character id, as text or as an ObjectId', () => {
        const id = new mongoose.Types.ObjectId();
        expect(String(asObjectId(String(id)))).toBe(String(id));
        expect(String(asObjectId(id))).toBe(String(id));
    });

    test.each([undefined, null, '', 'abc', 'aaaaaaaaaaaa', { $ne: null }, ['6b19c2fb2cd840382717d000'], 42])('refuses %p with 400', (bad) => {
        expect(() => asObjectId(bad)).toThrow(expect.objectContaining({ statusCode: 400 }));
    });
});

describe('admin booking list', () => {
    test('filters by a known status and refuses an unknown one', async () => {
        const admin = await makeUser('admin');
        expect((await api().get('/api/v1/admin/bookings?status=confirmed').set(auth(admin.token))).status).toBe(200);
        expect((await api().get('/api/v1/admin/bookings?status=open').set(auth(admin.token))).status).toBe(200);
        expect((await api().get('/api/v1/admin/bookings?status=bogus').set(auth(admin.token))).status).toBe(400);
    });
});

describe('plans and tickets refuse ids that are not ids', () => {
    test('plan actions answer 400, not 500, and change nothing', async () => {
        const c = await makeUser('customer');
        expect((await api().delete('/api/v1/plans/not-an-id').set(auth(c.token))).status).toBe(400);
        expect((await api().post('/api/v1/plans/not-an-id/tasks').set(auth(c.token)).send({ title: 'Book a DJ' })).status).toBe(400);
        expect((await api().patch('/api/v1/plans/not-an-id/tasks/x').set(auth(c.token)).send({ status: 'done' })).status).toBe(400);
    });

    test('a ticket for an event id that is an object is refused', async () => {
        const c = await makeUser('customer');
        const res = await api().post('/api/v1/tickets/purchase').set(auth(c.token)).send({ eventId: { $gt: '' } });
        expect(res.status).toBe(400);
    });
});

describe('design browsing', () => {
    test("a banned vendor's designs stay hidden, also when that vendor is asked for", async () => {
        const v = await makeUser('provider');
        await VendorDesign.create({ vendor: v.id, title: 'Rose arch', totalCost: 300, elements: [{ item: 'Arch', cost: 300 }], published: true });
        const before = await api().get(`/api/v1/designs?vendor=${v.id}`);
        expect(before.body.data).toHaveLength(1);

        await User.updateOne({ _id: v.id }, { status: 'banned' });
        expect((await api().get(`/api/v1/designs?vendor=${v.id}`)).body.data).toHaveLength(0);
        expect((await api().get('/api/v1/designs')).body.data).toHaveLength(0);
    });

    test('the event-type search is plain text', async () => {
        const v = await makeUser('provider');
        await VendorDesign.create({ vendor: v.id, title: 'Mehndi stage', eventType: 'Mehndi', totalCost: 300, elements: [{ item: 'Stage', cost: 300 }], published: true });
        expect((await api().get('/api/v1/designs?eventType=mehn')).body.data).toHaveLength(1);
        const odd = await api().get('/api/v1/designs?eventType=' + encodeURIComponent('(a+)+$'));
        expect(odd.status).toBe(200);
    });

    test('the budget ceiling keeps only designs at or under it', async () => {
        const v = await makeUser('provider');
        await VendorDesign.create({ vendor: v.id, title: 'Small', totalCost: 200, elements: [{ item: 'A', cost: 200 }], published: true });
        await VendorDesign.create({ vendor: v.id, title: 'Large', totalCost: 900, elements: [{ item: 'B', cost: 900 }], published: true });
        expect((await api().get('/api/v1/designs?maxCost=500')).body.data.map((d) => d.title)).toEqual(['Small']);
        expect((await api().get('/api/v1/designs')).body.data).toHaveLength(2);
        expect((await api().get('/api/v1/designs?maxCost=abc')).body.data).toHaveLength(2);
    });
});
