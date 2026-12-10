// Email sign-in: the role chosen on the form must be the account's own role.
const bcrypt = require('bcrypt');
const { api, PASSWORD } = require('../helpers');
const User = require('../../models/User');

const MISMATCH = 'This account is not authorized for the selected role.';
const ROLES = ['customer', 'provider', 'admin'];
const login = (body) => api().post('/api/v1/auth/login').send(body);

async function account(role) {
    const email = `${role}-${Math.random().toString(36).slice(2, 8)}@roles.test`;
    await User.create({ name: `Role ${role}`, email, role, password: await bcrypt.hash(PASSWORD, 10), isEmailVerified: true });
    return email;
}
const codeFor = (role) => (role === 'admin' ? { adminCode: process.env.ADMIN_SIGNUP_CODE } : {});

describe('email sign-in checks the chosen role', () => {
    for (const actual of ROLES) {
        for (const chosen of ROLES) {
            test(`a ${actual} account signing in as ${chosen} is ${actual === chosen ? 'let in' : 'refused'}`, async () => {
                const email = await account(actual);
                const res = await login({ email, password: PASSWORD, role: chosen, ...codeFor(actual) });
                if (actual === chosen) {
                    expect(res.status).toBe(200);
                    expect(res.body.user.role).toBe(actual);
                } else {
                    expect(res.status).toBe(403);
                    expect(res.body.message).toBe(MISMATCH);
                    expect(res.body.token).toBeUndefined();
                    expect(res.headers['set-cookie'] || []).toHaveLength(0);
                }
            });
        }
    }

    test('no role, or an unknown role, is refused with a clear message and no session', async () => {
        const email = await account('customer');
        for (const role of [undefined, '', 'hacker']) {
            const res = await login({ email, password: PASSWORD, ...(role !== undefined ? { role } : {}) });
            expect(res.status).toBe(400);
            expect(JSON.stringify(res.body)).toMatch(/Choose the role you are signing in as/);
            expect(res.body.token).toBeUndefined();
        }
    });

    test('a wrong password says only that, whatever role was chosen (no role is revealed)', async () => {
        const email = await account('provider');
        const res = await login({ email, password: 'Wrong!Pass77', role: 'customer' });
        expect(res.status).toBe(401);
        expect(res.body.message).toBe('Invalid email or password.');
    });
});

describe('app builds from before the role choice', () => {
    test.each(['/api/v1/auth/login', '/api/v1/auth/google'])('%s without a role tells the app user to update', async (path) => {
        const email = await account('customer');
        const res = await api().post(path).set('X-Client', 'smartevents-flutter').send({ email, password: PASSWORD, credential: 'x' });
        expect(res.status).toBe(426);
        expect(res.body.code).toBe('APP_UPDATE_REQUIRED');
        expect(res.body.message).toMatch(/update it to the latest version/);
        expect(res.body.token).toBeUndefined();
    });

    test('the current app, which sends the role, signs in as before', async () => {
        const email = await account('provider');
        const res = await login({ email, password: PASSWORD, role: 'provider' }).set('X-Client', 'smartevents-flutter');
        expect(res.status).toBe(200);
    });
});
