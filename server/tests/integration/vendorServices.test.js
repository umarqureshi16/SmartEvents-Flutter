// Service packages: input checks, and a vendor can only change their own.
const { api, makeUser, auth } = require('../helpers');
const VendorProfile = require('../../models/VendorProfile');
const Service = require('../../models/Service');

async function vendorWithProfile(name) {
    const vendor = await makeUser('provider', { name });
    await VendorProfile.findOneAndUpdate(
        { userId: vendor.id },
        { businessName: name, category: 'catering', location: 'Lahore' },
        { upsert: true, new: true },
    );
    return vendor;
}

const pkg = { title: 'Wedding Banquet Menu', category: 'catering', price: 1500, eventType: 'Wedding', description: 'Three mains and dessert.' };

describe('vendor service packages', () => {
    test('a vendor adds a package; an empty description gets the default', async () => {
        const v = await vendorWithProfile('Ayesha Caterers');
        const res = await api().post('/api/v1/vendor/services').set(auth(v.token)).send({ ...pkg, description: '' });
        expect(res.status).toBe(201);
        expect(res.body.service.description).toBe('Full professional service.');
    });

    test('bad input gets a 400 with a clear message, not a server error', async () => {
        const v = await vendorWithProfile('Bilal Caterers');
        const res = await api().post('/api/v1/vendor/services').set(auth(v.token)).send({ title: 'X', price: -5 });
        expect(res.status).toBe(400);
        const text = JSON.stringify(res.body);
        expect(text).toMatch(/Title must be at least 3 characters/);
        expect(text).toMatch(/Price must be more than 0/);
    });

    test('fields outside the package are ignored (the owner comes from the session)', async () => {
        const v = await vendorWithProfile('Chand Caterers');
        const other = await vendorWithProfile('Dua Caterers');
        const otherProfile = await VendorProfile.findOne({ userId: other.id });
        const res = await api().post('/api/v1/vendor/services').set(auth(v.token)).send({ ...pkg, vendorId: otherProfile._id, isHidden: true });
        expect(res.status).toBe(201);
        const mine = await VendorProfile.findOne({ userId: v.id });
        expect(String(res.body.service.vendorId)).toBe(String(mine._id));
    });

    test("another vendor cannot edit or delete someone else's package", async () => {
        const owner = await vendorWithProfile('Owner Caterers');
        const intruder = await vendorWithProfile('Intruder Caterers');
        const created = await api().post('/api/v1/vendor/services').set(auth(owner.token)).send(pkg);
        const id = created.body.service._id;

        const edit = await api().put(`/api/v1/vendor/services/${id}`).set(auth(intruder.token)).send({ price: 1 });
        expect(edit.status).toBe(404);
        const del = await api().delete(`/api/v1/vendor/services/${id}`).set(auth(intruder.token));
        expect(del.status).toBe(404);

        const still = await Service.findById(id);
        expect(still).not.toBeNull();
        expect(still.price).toBe(1500);
    });

    test('the owner can edit and delete their package', async () => {
        const owner = await vendorWithProfile('Edit Caterers');
        const id = (await api().post('/api/v1/vendor/services').set(auth(owner.token)).send(pkg)).body.service._id;
        const edit = await api().put(`/api/v1/vendor/services/${id}`).set(auth(owner.token)).send({ price: 1800 });
        expect(edit.status).toBe(200);
        expect(edit.body.service.price).toBe(1800);
        expect((await api().delete(`/api/v1/vendor/services/${id}`).set(auth(owner.token))).status).toBe(200);
        expect(await Service.findById(id)).toBeNull();
    });
});

describe('bad input gets a clear answer, not a server error', () => {
    test('ticket purchase with a malformed event id', async () => {
        const org = await makeUser('customer');
        const res = await api().post('/api/v1/tickets/purchase').set(auth(org.token)).send({ eventId: { $gt: '' } });
        expect(res.status).toBe(400);
    });

    test('cancelling a ticket with a malformed id', async () => {
        const org = await makeUser('customer');
        const res = await api().put('/api/v1/tickets/not-an-id/cancel').set(auth(org.token));
        expect(res.status).toBe(404);
    });

    test('unblocking a calendar day that is not a date', async () => {
        const v = await vendorWithProfile('Calendar Caterers');
        const res = await api().post('/api/v1/vendor/calendar/unblock').set(auth(v.token)).send({ date: 'nope' });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('That is not a valid date.');
    });
});
