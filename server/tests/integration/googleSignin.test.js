const { api, makeUser } = require('../helpers');
const User = require('../../models/User');
const env = require('../../config/env');
const { OAuth2Client } = require('google-auth-library');

// Google itself is not called in tests: its answers are stood in for.
const CLIENT_ID = env.GOOGLE_CLIENT_ID || 'test-client-id';
beforeAll(() => { env.GOOGLE_CLIENT_ID = CLIENT_ID; });
afterEach(() => jest.restoreAllMocks());

const idToken = (email, sub = `g-${email}`) => jest.spyOn(OAuth2Client.prototype, 'verifyIdToken')
    .mockResolvedValue({ getPayload: () => ({ sub, email, name: 'Google Person' }) });

/** Google's answers for an access token from the account chooser. */
function accessToken({ email, aud = CLIENT_ID, verified = 'true', name = 'Chosen Account' }) {
    return jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
        const u = String(url);
        if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
            return new Response(JSON.stringify({ aud, azp: aud, sub: `g-${email}`, email, email_verified: verified }), { status: 200 });
        }
        if (u.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
            return new Response(JSON.stringify({ name }), { status: 200 });
        }
        throw new Error(`unexpected fetch ${u}`);
    });
}

describe('Google sign-in: choosing the role and a different account', () => {
    test('a new Google account becomes the role picked on the sign-in page', async () => {
        idToken('new.organizer@test.com');
        const res = await api().post('/api/v1/auth/google').send({ credential: 'x', role: 'customer' });
        expect(res.status).toBe(200);
        expect(res.body.user.role).toBe('customer');
        expect(res.body.roleNote).toBeUndefined();
    });

    test('an existing vendor choosing Organizer is refused and not signed in', async () => {
        const v = await makeUser('provider');
        idToken(v.email);
        const res = await api().post('/api/v1/auth/google').send({ credential: 'x', role: 'customer' });
        expect(res.status).toBe(403);
        expect(res.body.message).toBe('This account is not authorized for the selected role.');
        expect(res.body.token).toBeUndefined();
        expect(res.headers['set-cookie'] || []).toHaveLength(0);
        const User = require('../../models/User');
        expect((await User.findById(v.id)).googleId).toBeFalsy(); // nothing changed
    });

    test('an existing organizer choosing Vendor is refused the same way', async () => {
        const o = await makeUser('customer');
        idToken(o.email);
        const res = await api().post('/api/v1/auth/google').send({ credential: 'x', role: 'provider' });
        expect(res.status).toBe(403);
        expect(res.body.message).toBe('This account is not authorized for the selected role.');
    });

    test('an existing account choosing its own role signs in', async () => {
        const v = await makeUser('provider');
        idToken(v.email);
        const res = await api().post('/api/v1/auth/google').send({ credential: 'x', role: 'provider' });
        expect(res.status).toBe(200);
        expect(res.body.user.role).toBe('provider');
    });

    test('a different account picked in Google\'s account chooser signs in with its access token', async () => {
        const spy = accessToken({ email: 'second.account@test.com' });
        const res = await api().post('/api/v1/auth/google').send({ accessToken: 'ya29.token', role: 'customer' });
        expect(res.status).toBe(200);
        expect(res.body.user).toMatchObject({ email: 'second.account@test.com', role: 'customer', name: 'Chosen Account' });
        expect(spy.mock.calls[0][0]).toContain('access_token=ya29.token');
        expect(await User.countDocuments({ email: 'second.account@test.com' })).toBe(1);
    });

    test('an access token issued to another app is refused', async () => {
        accessToken({ email: 'someone@test.com', aud: 'another-app.apps.googleusercontent.com' });
        const res = await api().post('/api/v1/auth/google').send({ accessToken: 'ya29.other', role: 'customer' });
        expect(res.status).toBe(401);
        expect(await User.countDocuments({ email: 'someone@test.com' })).toBe(0);
    });

    test('an unverified Google email is refused', async () => {
        accessToken({ email: 'unverified@test.com', verified: 'false' });
        const res = await api().post('/api/v1/auth/google').send({ accessToken: 'ya29.unverified', role: 'customer' });
        expect(res.status).toBe(400);
    });

    test('nothing from Google gets a clear message', async () => {
        const res = await api().post('/api/v1/auth/google').send({ role: 'customer' });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(/Google sign-in did not finish/);
    });
});

describe('Google sign-in needs a role', () => {
    test('no role, or a role nobody can pick, is refused before Google is asked', async () => {
        for (const role of [undefined, 'superadmin', 'hacker']) {
            const res = await api().post('/api/v1/auth/google').send({ credential: 'x', ...(role ? { role } : {}) });
            expect(res.status).toBe(400);
            expect(JSON.stringify(res.body)).toMatch(/Choose the role you are signing in as/);
        }
    });
});
