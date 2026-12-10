// Every role against every role-restricted area: only the right roles get in,
// everyone else gets 403 (signed in) or 401 (not signed in).
const { api, makeUser, auth } = require('../helpers');

const AREAS = [
    ['/api/v1/admin/users', ['admin', 'superadmin']],
    ['/api/v1/admin/stats', ['admin', 'superadmin']],
    ['/api/v1/admin/audit-logs', ['admin', 'superadmin']],
    ['/api/v1/super-admin/stats', ['superadmin']],
    ['/api/v1/super-admin/logs', ['superadmin']],
    ['/api/v1/super-admin/login-code', ['superadmin']],
    ['/api/v1/bookings/my', ['customer']],
    ['/api/v1/plans', ['customer']],
    ['/api/v1/live-requests/mine', ['customer']],
    ['/api/v1/bookings/organizer', ['provider', 'admin', 'superadmin']],
    ['/api/v1/events/organizer/my-events', ['provider', 'admin', 'superadmin']],
    ['/api/v1/designs/mine', ['provider']],
    ['/api/v1/live-requests/nearby', ['provider']],
];
const ROLES = ['customer', 'provider', 'admin', 'superadmin'];

describe('role-restricted areas', () => {
    const tokens = {};
    beforeEach(async () => {
        for (const r of ROLES) tokens[r] = (await makeUser(r)).token;
    });

    test.each(AREAS)('%s', async (path, allowed) => {
        expect((await api().get(path)).status).toBe(401);
        for (const r of ROLES) {
            const { status } = await api().get(path).set(auth(tokens[r]));
            if (allowed.includes(r)) expect([r, status]).not.toEqual([r, 403]);
            else expect([r, status]).toEqual([r, 403]);
            expect([r, status]).not.toEqual([r, 500]);
        }
    });
});
