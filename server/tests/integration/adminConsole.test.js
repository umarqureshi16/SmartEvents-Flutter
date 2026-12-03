const { api, makeUser, makeEvent, auth } = require('../helpers');
const Event = require('../../models/Event');
const Review = require('../../models/Review');
const Notification = require('../../models/Notification');
const AuditLog = require('../../models/AuditLog');
const Announcement = require('../../models/Announcement');

/** Admin console: user details, content moderation and announcements. */
describe('Admin console', () => {
    let admin, superadmin, vendor, customer, event;

    beforeEach(async () => {
        admin = await makeUser('admin');
        superadmin = await makeUser('superadmin');
        vendor = await makeUser('provider');
        customer = await makeUser('customer');
        event = await makeEvent(vendor.id, { title: 'Moderation Test Gala' });
    });

    const hide = (who, type, id, body) => api().put(`/api/v1/admin/content/${type}/${id}`).set(auth(who.token)).send(body);

    it('shows one user\'s full picture to admins only', async () => {
        await api().post('/api/v1/bookings').set(auth(customer.token)).send({ eventId: String(event._id), offerPrice: 400 });
        const res = await api().get(`/api/v1/admin/users/${vendor.id}`).set(auth(admin.token));
        expect(res.status).toBe(200);
        expect(res.body.data.user.email).toBe(vendor.email);
        expect(res.body.data.user.password).toBeUndefined();
        expect(res.body.data.counts.events).toBe(1);
        expect(res.body.data.counts.bookingsAsVendor.pending).toBe(1);
        expect(res.body.data.recentBookings).toHaveLength(1);
        expect((await api().get(`/api/v1/admin/users/${vendor.id}`).set(auth(customer.token))).status).toBe(403);
    });

    it('hides an event from public lists with a reason, tells the owner, and restores it', async () => {
        expect((await hide(admin, 'events', event._id, { action: 'hide', reason: 'x' })).status).toBe(400);
        const res = await hide(admin, 'events', event._id, { action: 'hide', reason: 'Misleading photos of the venue' });
        expect(res.status).toBe(200);

        const pub = await api().get('/api/v1/events');
        expect(pub.body.events.map((e) => e.title)).not.toContain('Moderation Test Gala');
        // The owner still sees it in their own list, and nobody can book it.
        expect((await Event.find({ createdBy: vendor.id }).setOptions({ withHidden: true })).length).toBe(1);
        const book = await api().post('/api/v1/bookings').set(auth(customer.token)).send({ eventId: String(event._id), offerPrice: 300 });
        expect(book.status).toBe(403);

        const note = await Notification.findOne({ recipient: vendor.id, title: 'Moderation notice' }).lean();
        expect(note.message).toMatch(/Misleading photos/);
        expect(await AuditLog.findOne({ action: 'CONTENT_HIDE', targetId: event._id })).toBeTruthy();

        const list = await api().get('/api/v1/admin/content').query({ type: 'events', status: 'hidden' }).set(auth(admin.token));
        expect(list.body.data.items.map((i) => i.title)).toContain('Moderation Test Gala');

        await hide(admin, 'events', event._id, { action: 'restore' });
        const again = await api().get('/api/v1/events');
        expect(again.body.events.map((e) => e.title)).toContain('Moderation Test Gala');
    });

    it('removes an abusive review, and only reviews can be deleted', async () => {
        const review = await Review.create({ event: event._id, user: customer.id, rating: 1, comment: 'Abusive words here' });
        expect((await hide(admin, 'events', event._id, { action: 'delete', reason: 'Not allowed here' })).status).toBe(400);
        const res = await hide(admin, 'reviews', review._id, { action: 'delete', reason: 'Abusive language' });
        expect(res.status).toBe(200);
        expect(await Review.findById(review._id)).toBeNull();
    });

    it('hidden reviews drop out of ratings', async () => {
        const review = await Review.create({ event: event._id, user: customer.id, rating: 1, comment: 'Spam spam spam' });
        await hide(admin, 'reviews', review._id, { action: 'hide', reason: 'Spam review' });
        expect(await Review.countDocuments({ event: event._id })).toBe(0);
        const avg = await Review.aggregate([{ $match: { event: event._id } }, { $group: { _id: null, n: { $sum: 1 } } }]);
        expect(avg).toHaveLength(0);
    });

    it('sends announcements to the chosen group and keeps a history', async () => {
        const bad = await api().post('/api/v1/admin/announcements').set(auth(admin.token)).send({ title: 'Hi', message: 'short', audience: 'everyone' });
        expect(bad.status).toBe(400);
        const res = await api().post('/api/v1/admin/announcements').set(auth(superadmin.token))
            .send({ title: 'Maintenance tonight', message: 'The app is offline from 2 to 3 am for upgrades.', audience: 'provider' });
        expect(res.status).toBe(200);
        expect(await Notification.countDocuments({ recipient: vendor.id, title: 'Maintenance tonight' })).toBe(1);
        expect(await Notification.countDocuments({ recipient: customer.id, title: 'Maintenance tonight' })).toBe(0);
        const hist = await api().get('/api/v1/admin/announcements').set(auth(admin.token));
        expect(hist.body.data[0]).toMatchObject({ title: 'Maintenance tonight', audience: 'provider' });
        expect(await Announcement.countDocuments()).toBe(1);
        expect((await api().post('/api/v1/admin/announcements').set(auth(vendor.token)).send({ title: 'x' })).status).toBe(403);
    });
});
