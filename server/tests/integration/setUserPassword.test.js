// Must be set before the app (and config/env.js) is loaded.
process.env.SUPERADMIN_LOGIN_CODE = 'Env-SA-code-55';

const { api, makeUser, auth } = require('../helpers');
const AuditLog = require('../../models/AuditLog');

const superAdminToken = async () => (await api().post('/api/v1/auth/super-admin').send({ code: 'Env-SA-code-55' })).body.token;
const setPassword = (token, id, password) => api().put(`/api/v1/super-admin/users/${id}/password`).set(auth(token)).send({ password });
const signIn = (email, password) => api().post('/api/v1/auth/login').send({ email, password, role: 'customer' });

describe('Super Admin sets a user\'s password', () => {
    test('the new password works and the old one stops working', async () => {
        const sa = await superAdminToken();
        const user = await makeUser('customer');
        const res = await setPassword(sa, user.id, 'Fresh!Key2027');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toContain('Fresh!Key2027');
        expect((await signIn(user.email, 'Fresh!Key2027')).status).toBe(200);
        expect((await signIn(user.email, 'Str0ng!Key9')).status).toBe(401);
        expect(await AuditLog.findOne({ action: 'USER_PASSWORD_SET', targetId: user.id })).toBeTruthy();
    });

    test('a Google account has no password: sign-in says so plainly, then works once one is set', async () => {
        const User = require('../../models/User');
        const g = await User.create({ name: 'Google Person', email: 'gperson@test.com', googleId: 'g-123', role: 'customer', isEmailVerified: true });
        const before = await signIn('gperson@test.com', 'Fresh!Key2027');
        expect(before.status).toBe(401);
        expect(before.body.message).toBe('Invalid email or password.');
        expect((await setPassword(await superAdminToken(), g._id, 'Fresh!Key2027')).status).toBe(200);
        expect((await signIn('gperson@test.com', 'Fresh!Key2027')).status).toBe(200);
    });

    test('the password rules still apply', async () => {
        const sa = await superAdminToken();
        const user = await makeUser('provider');
        const res = await setPassword(sa, user.id, 'weak');
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Password needs/);
    });

    test('only the Super Admin can do it', async () => {
        const admin = await makeUser('admin');
        const user = await makeUser('customer');
        expect((await setPassword(admin.token, user.id, 'Fresh!Key2027')).status).toBe(403);
        expect((await setPassword(user.token, user.id, 'Fresh!Key2027')).status).toBe(403);
    });

    test('the user list never carries passwords', async () => {
        const sa = await superAdminToken();
        await makeUser('customer');
        const res = await api().get('/api/v1/admin/users').set(auth(sa));
        expect(res.status).toBe(200);
        expect(res.body.data.every((u) => u.password === undefined)).toBe(true);
    });
});
