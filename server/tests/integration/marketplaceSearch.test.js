const { api, makeUser, makeEvent, auth } = require('../helpers');

const DAY = 86400000;
const titles = (res) => (res.body.events || []).map((e) => e.title);

describe('Event marketplace', () => {
    test('events whose date has passed are left out, unless asked for', async () => {
        const vendor = await makeUser('provider');
        await makeEvent(vendor.id, { title: 'Next Month Gala' });
        await makeEvent(vendor.id, { title: 'Last Week Party', date: new Date(Date.now() - 7 * DAY) });
        const list = await api().get('/api/v1/events');
        expect(titles(list)).toContain('Next Month Gala');
        expect(titles(list)).not.toContain('Last Week Party');
        expect(titles(await api().get('/api/v1/events?includePast=true'))).toContain('Last Week Party');
    });

    test('the search box also finds events by venue', async () => {
        const vendor = await makeUser('provider');
        await makeEvent(vendor.id, { title: 'Garden Lunch', location: 'Model Town, Lahore' });
        expect(titles(await api().get('/api/v1/events?search=model town'))).toContain('Garden Lunch');
    });

    test('brackets and other symbols in a search do not break it', async () => {
        for (const url of ['/api/v1/events?search=(', '/api/v1/events?location=[', '/api/v1/vendor/list?search=(', '/api/v1/vendor/list?location=*']) {
            expect((await api().get(url)).status).toBe(200);
        }
    });

    test('an event that already took place cannot be booked on its own date', async () => {
        const vendor = await makeUser('provider');
        const organizer = await makeUser('customer');
        const past = await makeEvent(vendor.id, { title: 'Yesterday Show', date: new Date(Date.now() - 3 * DAY) });
        const res = await api().post('/api/v1/bookings').set(auth(organizer.token)).send({ eventId: past._id, offerPrice: 4000 });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/already taken place/);
    });
});
