const { api, makeUser, auth } = require('../helpers');
const User = require('../../models/User');
const authService = require('../../services/authService');

// An account made with Google, signed in (as the Google flow would leave it).
async function googleUser() {
    const user = await User.create({ name: 'Google Person', email: `g-${Date.now()}@test.com`, googleId: `g-${Math.random()}`, role: 'customer', isEmailVerified: true });
    const token = authService.generateToken({ id: user._id, role: user.role });
    return { user, token };
}
const status = (token) => api().get('/api/v1/auth/password').set(auth(token));
const change = (token, body) => api().put('/api/v1/auth/password').set(auth(token)).send(body);
const signIn = (email, password) => api().post('/api/v1/auth/login').send({ email, password, role: 'customer' });

describe('Accounts made with Google can add a password', () => {
    test('a Google account starts without a password and can set one without a current password', async () => {
        const { user, token } = await googleUser();
        expect((await status(token)).body.data).toEqual({ hasPassword: false, google: true });

        const res = await change(token, { newPassword: 'Fresh!Key2027' });
        expect(res.status).toBe(200);
        expect(res.body.message).toMatch(/sign in with your email and password/);
        expect((await status(token)).body.data.hasPassword).toBe(true);
        expect((await signIn(user.email, 'Fresh!Key2027')).status).toBe(200);
    });

    test('once it has a password, changing it needs the current one', async () => {
        const { token } = await googleUser();
        await change(token, { newPassword: 'Fresh!Key2027' });
        expect((await change(token, { newPassword: 'Other!Key2028' })).status).toBe(400);
        expect((await change(token, { currentPassword: 'Fresh!Key2027', newPassword: 'Other!Key2028' })).status).toBe(200);
    });

    test('the password rules apply to a first password too', async () => {
        const { token } = await googleUser();
        expect((await change(token, { newPassword: 'weak' })).status).toBe(400);
        expect((await change(token, { newPassword: 'Google!Person1' })).status).toBe(400);
    });

    test('an email account still needs its current password', async () => {
        const u = await makeUser('customer');
        expect((await status(u.token)).body.data).toEqual({ hasPassword: true, google: false });
        expect((await change(u.token, { newPassword: 'Other!Key2028' })).status).toBe(400);
    });
});
