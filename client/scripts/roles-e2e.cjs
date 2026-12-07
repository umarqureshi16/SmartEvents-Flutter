/**
 * Every role, end to end, in a real browser: signs up through the sign-up
 * form (organizer and vendor), signs in through the sign-in form (organizer,
 * vendor, admin with the admin code, Super Admin with the access code), then
 * opens each page that role uses and fails on uncaught exceptions, console
 * errors, error screens or empty pages.
 *
 *   node scripts/roles-e2e.cjs [siteUrl] [apiUrl]
 *
 * For a LOCAL test setup only: it creates accounts. Needs the site and the API
 * running, and these local test values in the environment (never real ones):
 *   E2E_PASSWORD, E2E_ADMIN_CODE (ADMIN_SIGNUP_CODE), E2E_SUPERADMIN_CODE
 */
const puppeteer = require('puppeteer-core');

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SITE = (process.argv[2] || 'http://localhost:5173').replace(/\/$/, '');
const API = (process.argv[3] || 'http://localhost:5000/api/v1').replace(/\/$/, '');
const { E2E_PASSWORD: PASSWORD, E2E_ADMIN_CODE: ADMIN_CODE, E2E_SUPERADMIN_CODE: SA_CODE } = process.env;

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE) || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(API)) {
    console.error('This test creates accounts, so it only runs against a local site and API.');
    process.exit(2);
}
if (!PASSWORD || !ADMIN_CODE || !SA_CODE) {
    console.error('Set E2E_PASSWORD, E2E_ADMIN_CODE and E2E_SUPERADMIN_CODE to the local test values.');
    process.exit(2);
}

const stamp = Date.now().toString(36);
const ROUTES = {
    customer: ['/dashboard', '/live-requests', '/bookings', '/events', '/vendors', '/planner', '/budget-tracker', '/ai-concierge',
        '/design-lab/user/me', '/tickets', '/favorites', '/me', '/notifications', '/settings'],
    provider: ['/dashboard', '/live-requests', '/leads', '/services', '/my-events', '/design-studio', '/design-lab/user/me',
        '/my-profile', '/calendar', '/revenue', '/reviews', '/staff/scanner', '/notifications', '/settings', '/ai-concierge'],
    admin: ['/dashboard', '/admin/users', '/admin/events', '/admin/content', '/admin/announcements', '/events', '/vendors', '/settings'],
    superadmin: ['/dashboard', '/admin/users', '/admin/content', '/admin/announcements', '/settings'],
};
const IGNORE = [/DevTools/i, /React Router Future Flag/i, /favicon/i, /fonts\.googleapis/i, /GSI_LOGGER/i, /openverse|\/inspiration\/image/i,
    /status of 401/i]; // "not signed in yet" answers before sign-in

const results = [];
const note = (role, step, ok, detail = '') => {
    results.push({ role, step, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${role.padEnd(10)} ${step}${detail ? `  — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function typeInto(page, selector, text) {
    await page.waitForSelector(selector, { visible: true, timeout: 15000 });
    await page.click(selector, { clickCount: 3 });
    await page.type(selector, text);
}

async function clickText(page, tag, text) {
    const ok = await page.evaluate((tag, text) => {
        const all = [...document.querySelectorAll(tag)];
        const el = all.find((e) => e.innerText.trim() === text) || all.find((e) => e.innerText.trim().includes(text));
        if (el) el.click();
        return Boolean(el);
    }, tag, text);
    if (!ok) throw new Error(`no ${tag} with "${text}"`);
}

const waitForPath = (page, re, ms = 20000) => page.waitForFunction((src) => new RegExp(src).test(location.pathname), { timeout: ms }, re.source);

async function signUp(page, role, email) {
    await page.goto(`${SITE}/signup`, { waitUntil: 'networkidle2' });
    await page.evaluate((label) => {
        const span = [...document.querySelectorAll('span')].find((e) => e.innerText.trim() === label);
        (span.closest('button,[role="button"],label') || span.parentElement.parentElement).click();
    }, role === 'provider' ? 'Vendor' : 'Organizer');
    await typeInto(page, 'input[name="name"]', role === 'provider' ? 'Bilal Caterers' : 'Ayesha Khan');
    await typeInto(page, 'input[name="email"]', email);
    await typeInto(page, 'input[name="password"]', PASSWORD);
    if (role === 'provider') await page.select('select[name="category"]', 'catering');
    await page.click('form button[type="submit"]');
    // A finished sign-up shows "Account created" (no email check) or "Verify your email".
    await page.waitForFunction(() => /Account created|Verify your email/.test(document.body.innerText)
        || document.querySelector('[role="status"]'), { timeout: 20000 });
    const text = await page.evaluate(() => document.body.innerText);
    if (/Account created/.test(text)) return 'account created';
    if (/Verify your email/.test(text)) return 'needs email check';
    throw new Error(`sign-up refused: ${text.match(/[^\n]*(password|email|name)[^\n]*/i)?.[0] || 'see screen'}`);
}

async function signIn(page, email, { adminCode } = {}) {
    await page.goto(`${SITE}/login`, { waitUntil: 'networkidle2' });
    if (adminCode) {
        await clickText(page, 'button', 'Signing in as Admin?');
        await typeInto(page, '#admin-code', adminCode);
    }
    await typeInto(page, 'input[name="email"]', email);
    await typeInto(page, 'input[name="password"]', PASSWORD);
    await page.click('form button[type="submit"]');
    await waitForPath(page, /^\/(dashboard|admin.*)?$/);
}

async function superAdminSignIn(page) {
    await page.goto(`${SITE}/login`, { waitUntil: 'networkidle2' });
    await clickText(page, 'button', 'Super Admin');
    await typeInto(page, '#super-code', SA_CODE);
    await clickText(page, 'button', 'Sign in as Super Admin');
    await waitForPath(page, /^\/(dashboard|admin.*)?$/);
}

async function checkRoutes(page, role, errors) {
    for (const route of ROUTES[role]) {
        errors.length = 0;
        await page.goto(`${SITE}${route}`, { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
        await sleep(1200);
        const state = await page.evaluate(() => ({
            path: location.pathname,
            text: (document.querySelector('main') || document.body).innerText.trim().length,
            boom: /something went wrong|unexpected application error/i.test(document.body.innerText),
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
        }));
        const problems = [];
        if (state.path === '/login') problems.push('sent to sign in');
        else if (state.path !== route) problems.push(`redirected to ${state.path}`);
        if (state.boom) problems.push('error screen');
        if (state.text < 40) problems.push('empty page');
        if (state.overflow) problems.push('wider than the screen');
        problems.push(...errors.map((e) => e.slice(0, 140)));
        note(role, `page ${route}`, problems.length === 0, problems.join('; '));
    }
}

async function asRole(browser, role, run) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(`exception: ${e.message}`));
    page.on('console', (m) => {
        if (m.type() === 'error' && !IGNORE.some((re) => re.test(m.text()))) errors.push(`console: ${m.text()}`);
    });
    try {
        await run(page, errors);
    } catch (e) {
        const where = await page.evaluate(() => `${location.pathname}: ${document.body.innerText.replace(/\s+/g, ' ').slice(0, 200)}`).catch(() => '');
        note(role, 'flow', false, `${e.message.split('\n')[0]} at ${where}${errors.length ? ` | ${errors.slice(0, 3).join(' | ')}` : ''}`);
    }
    await ctx.close();
}

(async () => {
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

    for (const role of ['customer', 'provider']) {
        const email = `e2e-${role}-${stamp}@local.test`;
        await asRole(browser, role, async (page, errors) => {
            const after = await signUp(page, role, email);
            note(role, 'sign up through the form', after === 'account created', after);
            await signIn(page, email);
            note(role, 'sign in through the form', true);
            await checkRoutes(page, role, errors);
        });
    }

    // The Super Admin signs in with the code, then creates an admin, who signs in with the admin code.
    const adminEmail = `e2e-admin-${stamp}@local.test`;
    await asRole(browser, 'superadmin', async (page, errors) => {
        await superAdminSignIn(page);
        note('superadmin', 'sign in with the access code', true);
        const made = await page.evaluate(async (api, body) => {
            const t = await fetch(`${api}/auth/super-admin`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ code: body.code }) }).then((r) => r.json());
            const r = await fetch(`${api}/super-admin/users`, {
                method: 'POST', credentials: 'include',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${t.token}` },
                body: JSON.stringify({ name: 'Sana Admin', email: body.email, password: body.password, role: 'admin' }),
            });
            return r.status;
        }, API, { code: SA_CODE, email: adminEmail, password: PASSWORD });
        note('superadmin', 'create an admin account', made === 201, `status ${made}`);
        await checkRoutes(page, 'superadmin', errors);
    });
    await asRole(browser, 'admin', async (page, errors) => {
        await signIn(page, adminEmail, { adminCode: ADMIN_CODE });
        note('admin', 'sign in with email, password and admin code', true);
        await checkRoutes(page, 'admin', errors);
    });

    await browser.close();
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
})();
