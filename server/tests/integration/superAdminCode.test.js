// Must be set before the app (and config/env.js) is loaded.
process.env.SUPERADMIN_LOGIN_CODE = 'Env-SA-code-77';
process.env.ADMIN_SIGNUP_CODE = 'test-admin-code-123';

const bcrypt = require('bcrypt');
const { api, makeUser, auth, PASSWORD } = require('../helpers');
const User = require('../../models/User');
const AuditLog = require('../../models/AuditLog');
const PlatformSetting = require('../../models/PlatformSetting');

const codeSignIn = (code) => api().post('/api/v1/auth/super-admin').send({ code });
const makeSuperAdmin = async (email = `sa-${Date.now()}@test.com`) =>
    User.create({ name: 'Owner', email, password: await bcrypt.hash(PASSWORD, 10), role: 'superadmin', isEmailVerified: true });
const superAdminToken = async () => (await codeSignIn('Env-SA-code-77')).body.token;

describe('Super Admin signs in with the access code only', () => {
    test('the right code signs in to the Super Admin account, with no email or password', async () => {
        const owner = await makeSuperAdmin();
        const res = await codeSignIn('Env-SA-code-77');
        expect(res.status).toBe(200);
        expect(res.body.user).toMatchObject({ role: 'superadmin', email: owner.email });
        expect((await api().get('/api/v1/super-admin/stats').set(auth(res.body.token))).status).toBe(200);
        expect(await AuditLog.findOne({ action: 'SUPERADMIN_CODE_SIGNIN' })).toBeTruthy();
    });

    test('a wrong or empty code is refused and gives no session', async () => {
        await makeSuperAdmin();
        const wrong = await codeSignIn('Env-SA-code-78');
        expect(wrong.status).toBe(401);
        expect(wrong.body.message).toBe('The Super Admin access code is incorrect.');
        expect(wrong.body.token).toBeUndefined();
        expect(wrong.headers['set-cookie']).toBeUndefined();
        expect((await codeSignIn('')).status).toBe(400);
        expect((await api().post('/api/v1/auth/super-admin').send({ code: { $ne: null } })).status).toBe(400);
    });

    test('with no Super Admin yet, the code creates the account', async () => {
        const res = await codeSignIn('Env-SA-code-77');
        expect(res.status).toBe(200);
        expect(await User.countDocuments({ role: 'superadmin' })).toBe(1);
    });

    test('email and password no longer sign the Super Admin in', async () => {
        const owner = await makeSuperAdmin();
        const res = await api().post('/api/v1/auth/login').send({ email: owner.email, password: PASSWORD, adminCode: 'test-admin-code-123', role: 'superadmin' });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SUPERADMIN_USE_CODE');
    });

    test('a wrong password does not reveal that the email is the Super Admin', async () => {
        const owner = await makeSuperAdmin();
        const res = await api().post('/api/v1/auth/login').send({ email: owner.email, password: 'Wrong!Pass1', role: 'superadmin' });
        expect(res.status).toBe(401);
        expect(res.body.message).toBe('Invalid email or password.');
    });

    test('a new code set from the console replaces the old one and is stored hashed', async () => {
        await makeSuperAdmin();
        const token = await superAdminToken();
        const weak = await api().put('/api/v1/super-admin/login-code').set(auth(token)).send({ code: 'onlyletters' });
        expect(weak.status).toBe(400);
        const res = await api().put('/api/v1/super-admin/login-code').set(auth(token)).send({ code: 'New-SA-code-2026' });
        expect(res.status).toBe(200);
        expect(res.body.data.source).toBe('console');
        expect(JSON.stringify(res.body)).not.toContain('New-SA-code-2026');
        expect((await PlatformSetting.findOne({ key: 'superAdminLoginCodeHash' })).value).not.toBe('New-SA-code-2026');
        expect((await codeSignIn('Env-SA-code-77')).status).toBe(401);
        expect((await codeSignIn('New-SA-code-2026')).status).toBe(200);
    });
});

describe('Super Admin creates accounts and sets their role', () => {
    test('creates an admin who can sign in at once', async () => {
        await makeSuperAdmin();
        const token = await superAdminToken();
        const res = await api().post('/api/v1/super-admin/users').set(auth(token))
            .send({ name: 'New Admin', email: 'newadmin@test.com', password: PASSWORD, role: 'admin' });
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({ role: 'admin', isEmailVerified: true });
        expect(res.body.data.password).toBeUndefined();
        const login = await api().post('/api/v1/auth/login').send({ email: 'newadmin@test.com', password: PASSWORD, adminCode: 'test-admin-code-123', role: 'admin' });
        expect(login.status).toBe(200);
        expect(await AuditLog.findOne({ action: 'ACCOUNT_CREATED' })).toBeTruthy();
    });

    test('then changes that account\'s role', async () => {
        await makeSuperAdmin();
        const token = await superAdminToken();
        const created = await api().post('/api/v1/super-admin/users').set(auth(token))
            .send({ name: 'Role Change', email: 'rolechange@test.com', password: PASSWORD, role: 'customer' });
        const res = await api().put(`/api/v1/admin/users/${created.body.data.id}/role`).set(auth(token)).send({ role: 'admin' });
        expect(res.status).toBe(200);
        expect((await User.findById(created.body.data.id)).role).toBe('admin');
    });

    test('refuses a second Super Admin, weak passwords and duplicate emails', async () => {
        await makeSuperAdmin();
        const token = await superAdminToken();
        const send = (body) => api().post('/api/v1/super-admin/users').set(auth(token)).send({ name: 'Someone', email: 'x@test.com', password: PASSWORD, role: 'admin', ...body });
        expect((await send({ role: 'superadmin' })).status).toBe(400);
        expect((await send({ password: 'short' })).status).toBe(400);
        expect((await send({})).status).toBe(201);
        expect((await send({})).status).toBe(409);
    });

    test.each(['admin', 'provider', 'customer'])('a %s cannot create accounts or touch the code', async (role) => {
        const u = await makeUser(role);
        expect((await api().post('/api/v1/super-admin/users').set(auth(u.token)).send({ name: 'Nope', email: 'nope@test.com', password: PASSWORD, role: 'admin' })).status).toBe(403);
        expect((await api().get('/api/v1/super-admin/login-code').set(auth(u.token))).status).toBe(403);
        expect((await api().put('/api/v1/super-admin/login-code').set(auth(u.token)).send({ code: 'Hack-code-123' })).status).toBe(403);
    });
});
