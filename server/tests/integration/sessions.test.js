// Sessions: how tokens are checked, how long they last, and that signing out
// ends the session on the server (a copied token stops working at once).
const jwt = require('jsonwebtoken');
const { api, makeUser, auth, PASSWORD } = require('../helpers');
const { JWT_SECRET } = require('../../middleware/authMiddleware');
const authService = require('../../services/authService');

const ORIGIN = require('../../config/env').allowedOrigins[0];
const me = (token) => api().get('/api/v1/auth/me').set(auth(token));

describe('tokens', () => {
    test('an access token lasts a day and a refresh token a week, each carrying a session id', async () => {
        const u = await makeUser('customer');
        const access = jwt.decode(u.token);
        const refresh = jwt.decode(u.refreshToken);
        expect(access.exp - access.iat).toBe(24 * 60 * 60);
        expect(refresh.exp - refresh.iat).toBe(7 * 24 * 60 * 60);
        expect(access.typ).toBe('access');
        expect(refresh.typ).toBe('refresh');
        expect(access.sid).toBeTruthy();
        expect(access.sid).toBe(refresh.sid);
    });

    test('an expired token is refused with TOKEN_EXPIRED (so the app refreshes)', async () => {
        const u = await makeUser('customer');
        const expired = jwt.sign({ id: u.id, role: 'customer', typ: 'access', exp: Math.floor(Date.now() / 1000) - 10 }, JWT_SECRET);
        const res = await me(expired);
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('TOKEN_EXPIRED');
    });

    test('a token signed with another key, or altered, is refused', async () => {
        const u = await makeUser('customer');
        const forged = jwt.sign({ id: u.id, role: 'superadmin', typ: 'access' }, 'not-the-server-secret');
        expect((await me(forged)).status).toBe(401);
        const [h, , s] = u.token.split('.');
        const body = Buffer.from(JSON.stringify({ ...jwt.decode(u.token), role: 'superadmin' })).toString('base64url');
        expect((await me(`${h}.${body}.${s}`)).status).toBe(401);
    });

    test('an unsigned ("alg: none") token is refused', async () => {
        const u = await makeUser('customer');
        const none = jwt.sign({ id: u.id, role: 'admin', typ: 'access' }, null, { algorithm: 'none' });
        expect((await me(none)).status).toBe(401);
    });

    test('a refresh token cannot be used as an access token', async () => {
        const u = await makeUser('customer');
        expect((await me(u.refreshToken)).status).toBe(401);
    });

    test('the role comes from the database, not the token', async () => {
        const u = await makeUser('customer');
        const claimsAdmin = authService.generateToken({ id: u.id, role: 'admin' });
        const res = await api().get('/api/v1/admin/users').set(auth(claimsAdmin));
        expect(res.status).toBe(403);
    });
});

describe('signing out ends the session on the server', () => {
    test('the access and refresh tokens stop working at once', async () => {
        const u = await makeUser('customer');
        expect((await me(u.token)).status).toBe(200);

        const out = await api().post('/api/v1/auth/logout').set(auth(u.token));
        expect(out.status).toBe(200);

        const after = await me(u.token);
        expect(after.status).toBe(401);
        expect(after.body.code).toBe('TOKEN_REVOKED');
        const refreshed = await api().post('/api/v1/auth/refresh').send({ refreshToken: u.refreshToken });
        expect(refreshed.status).toBe(401);
    });

    test('a browser session (cookies) ends too, and the cookies are cleared', async () => {
        const u = await makeUser('customer');
        const login = await api().post('/api/v1/auth/login').set('X-Auth-Mode', 'cookie').send({ email: u.email, password: PASSWORD, role: 'customer' });
        const cookies = (login.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
        expect((await api().get('/api/v1/auth/me').set('Cookie', cookies)).status).toBe(200);

        const out = await api().post('/api/v1/auth/logout').set('Origin', ORIGIN).set('Cookie', cookies);
        expect((out.headers['set-cookie'] || []).some((c) => c.startsWith('access_token=;'))).toBe(true);
        // The old cookie values, replayed, no longer open the account.
        expect((await api().get('/api/v1/auth/me').set('Cookie', cookies)).status).toBe(401);
    });

    test('signing out on one device leaves the others signed in', async () => {
        const u = await makeUser('provider');
        const second = await api().post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD, role: 'provider' });
        await api().post('/api/v1/auth/logout').set(auth(u.token));
        expect((await me(u.token)).status).toBe(401);
        expect((await me(second.body.token)).status).toBe(200);
    });

    test('a token refreshed from a session belongs to it and ends with it', async () => {
        const u = await makeUser('customer');
        const fresh = (await api().post('/api/v1/auth/refresh').send({ refreshToken: u.refreshToken })).body.token;
        expect(jwt.decode(fresh).sid).toBe(jwt.decode(u.token).sid);
        await api().post('/api/v1/auth/logout').set(auth(u.token));
        expect((await me(fresh)).status).toBe(401);
    });

    test('signing out with no session, or a junk token, is harmless', async () => {
        expect((await api().post('/api/v1/auth/logout')).status).toBe(200);
        expect((await api().post('/api/v1/auth/logout').set('Authorization', 'Bearer junk')).status).toBe(200);
    });
});
