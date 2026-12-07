jest.mock('../../services/groqClient', () => {
    const actual = jest.requireActual('../../services/groqClient');
    return { ...actual, complete: jest.fn() };
});

const { complete } = require('../../services/groqClient');
const { api, makeUser, auth } = require('../helpers');
const { privateAddress, proxyImage, sign } = require('../../services/designLab');

const kit = (u, body) => api().post('/api/v1/designs/kit').set(auth(u.token)).send(body);
const reply = (o) => ({ choices: [{ message: { content: JSON.stringify(o) } }] });

afterEach(() => complete.mockReset());

describe('AI design kit (suggestions and pictures, the designer designs)', () => {
    test('the AI suggests the pieces, a palette and tips; bad colours and empty pieces are dropped', async () => {
        complete.mockResolvedValue(reply({
            summary: 'Royal Mughal mehndi in maroon and gold.',
            palette: ['#7a1f2b', '#d4af37', 'gold', '#fffff0'],
            pieces: [
                { name: 'Stage backdrop', tip: 'Carved jaali arch with drapes.', query: 'mughal jaali mehndi stage' },
                { name: 'Entrance', tip: 'Marigold tunnel.', query: 'marigold entrance tunnel' },
                { name: '', tip: 'no name', query: 'x' },
                { name: 'Lighting', tip: 'Brass lanterns.', query: 'brass lantern decor <script>' },
            ],
            tips: ['Keep gold as the accent.'],
        }));
        const u = await makeUser('provider');
        const res = await kit(u, { eventType: 'Mehndi', theme: 'Mughal royal' });
        expect(res.status).toBe(200);
        const d = res.body.data;
        expect(d.source).toBe('ai');
        expect(d.palette).toEqual(['#7a1f2b', '#d4af37', '#fffff0']);
        expect(d.pieces.map((p) => p.name)).toEqual(['Stage backdrop', 'Entrance', 'Lighting']);
        expect(d.pieces[2].query).not.toContain('<');
        const pics = await api().get('/api/v1/designs/kit/pictures').query({ q: d.pieces[0].query }).set(auth(u.token));
        expect(pics.status).toBe(200);
        expect(Array.isArray(pics.body.data.pictures)).toBe(true);
        expect(complete.mock.calls[0][0].messages[0].content).toContain('Do not design it');
    });

    test('without the AI it still gives a full kit for the theme', async () => {
        complete.mockRejectedValue(new Error('AI is not configured'));
        const u = await makeUser('customer');
        const res = await kit(u, { eventType: 'Birthday', theme: 'Jungle' });
        expect(res.status).toBe(200);
        expect(res.body.data.source).toBe('template');
        expect(res.body.data.pieces.length).toBeGreaterThanOrEqual(5);
        expect(res.body.data.pieces[0].query).toContain('jungle birthday');
    });

    test('checks its input and needs a signed-in user', async () => {
        const u = await makeUser('provider');
        expect((await kit(u, { eventType: '' })).status).toBe(400);
        expect((await kit(u, { eventType: 'Wedding', theme: 'x'.repeat(61) })).status).toBe(400);
        expect((await api().post('/api/v1/designs/kit').send({ eventType: 'Wedding' })).status).toBe(401);
    });

    test('the picture proxy never reaches private or local addresses', async () => {
        for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
            expect(privateAddress(ip)).toBe(true);
        }
        expect(privateAddress('142.250.181.206')).toBe(false);
        for (const url of ['https://localhost/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://metadata.internal/a.png']) {
            await expect(proxyImage(url, sign(url))).rejects.toThrow('not valid');
        }
        await expect(proxyImage('https://example.com/a.png', 'wrong')).rejects.toThrow('not valid');
    });
});
