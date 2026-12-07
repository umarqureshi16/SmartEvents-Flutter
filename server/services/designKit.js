/**
 * Design kit: the AI only suggests, the designer designs.
 *
 * For an event and a theme the AI names the pieces a decorator would build
 * (backdrop, entrance, centrepiece, lighting...), a palette and a few tips,
 * each piece with a picture search. Pictures for every piece come from Google
 * Images (when GOOGLE_CSE_KEY and GOOGLE_CSE_ID are set) or from Openverse's
 * openly licensed photos. The designer drags the pictures onto the Design
 * Studio canvas as reference pieces and builds their own design from them.
 * When the AI is unavailable a fixed set of pieces is used, so the kit always
 * works.
 */
const env = require('../config/env');
const User = require('../models/User');
const { complete } = require('./groqClient');
const { cultureFor } = require('../config/regions');
const { openverse, wikimedia, proxied } = require('./designLab');

const HEX = /^#[0-9a-f]{6}$/i;
const clean = (s, n) => String(s || '').replace(/[^\p{L}\p{N}\s',&.-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const PER_PIECE = 6;
const PICTURE_WAIT_MS = 9000;
const AI_WAIT_MS = 15000;

/** The pieces every decor setup is built from, used when the AI is unavailable. */
const PIECES = [
    ['Stage backdrop', 'The wall behind the couple or the main stage, the first thing guests photograph.', 'stage backdrop'],
    ['Entrance', 'An arch or tunnel that sets the mood as guests arrive.', 'entrance arch decoration'],
    ['Centrepiece', 'What sits on each guest table; keep it low so people can talk across it.', 'table centerpiece'],
    ['Lighting', 'Fairy lights, lanterns or chandeliers that carry the theme after dark.', 'event lighting decor'],
    ['Seating', 'The couple\'s or guest of honour\'s seat, and the guest chairs and covers.', 'stage sofa seating decor'],
    ['Florals', 'Garlands, flower walls and hanging strings in the theme colours.', 'flower decoration'],
];
const PALETTE = { formal: ['#7a1f2b', '#d4af37', '#fffff0', '#0f7b4b'], party: ['#2e5aac', '#f2c94c', '#f4a6c0', '#ffffff'] };

function fallback(eventType, theme) {
    const t = theme ? `${theme} ` : '';
    const party = /birthday|party|kid|baby|shower/i.test(eventType);
    return {
        summary: `${theme || 'Your theme'} ${eventType}: start from the backdrop, then carry its colours through the entrance, tables and lights.`,
        palette: PALETTE[party ? 'party' : 'formal'],
        pieces: PIECES.map(([name, tip, q]) => ({ name, tip, query: `${t}${eventType} ${q}`.toLowerCase() })),
        tips: ['Repeat two or three colours everywhere; one accent is enough.', 'Mix a large piece (backdrop) with small repeated ones (centrepieces) so the room feels designed, not crowded.'],
        source: 'template',
    };
}

async function suggest(eventType, theme, idea, culture) {
    const prompt = `You help an event decorator plan a ${theme ? `"${theme}" themed ` : ''}${eventType} in ${culture.label}${idea ? ` (their idea: ${idea})` : ''}.
Stay true to how this event is celebrated there: ${culture.event}. Regional touches: ${culture.place}.
Do not design it. List the 6 pieces the decorator should build (for example stage backdrop, entrance, centrepiece, lighting, seating, florals, cake or mehndi table, photo corner), choosing the ones that matter for this event.
For each piece: a short name, one practical sentence on how to do it in this theme, and an image search of 3 to 6 words that would find real photos of exactly that piece in this theme.
Also give the theme's signature palette (4 hex colours a professional would use), one sentence summing up the look, and 3 short tips.
Reply with JSON only: {"summary":"string","palette":["#hex"],"pieces":[{"name":"string","tip":"string","query":"string"}],"tips":["string"]}`;
    const res = await complete({ messages: [{ role: 'user', content: prompt }], temperature: 0.7, max_tokens: 900, response_format: { type: 'json_object' } });
    const raw = JSON.parse(res?.choices?.[0]?.message?.content || '{}');
    const pieces = (Array.isArray(raw.pieces) ? raw.pieces : [])
        .map((p) => ({ name: clean(p?.name, 40), tip: clean(p?.tip, 220), query: clean(p?.query, 70).toLowerCase() }))
        .filter((p) => p.name && p.query)
        .slice(0, 8);
    const palette = (Array.isArray(raw.palette) ? raw.palette : []).map(String).filter((c) => HEX.test(c)).slice(0, 5);
    if (pieces.length < 3) throw new Error('too few pieces');
    return {
        summary: clean(raw.summary, 240),
        palette: palette.length >= 2 ? palette : PALETTE.formal,
        pieces,
        tips: (Array.isArray(raw.tips) ? raw.tips : []).map((t) => clean(t, 160)).filter(Boolean).slice(0, 4),
        source: 'ai',
    };
}

// ------------------------------------------------------------------ pictures

const googleCache = new Map();
const googleOn = () => Boolean(env.GOOGLE_CSE_KEY && env.GOOGLE_CSE_ID);

/** Google Programmable Search, image results (safe search on). */
async function google(query) {
    const hit = googleCache.get(query);
    if (hit && Date.now() - hit.at < 12 * 3600 * 1000) return hit.results;
    const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(env.GOOGLE_CSE_KEY)}&cx=${encodeURIComponent(env.GOOGLE_CSE_ID)}`
        + `&searchType=image&safe=active&num=${PER_PIECE}&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`Google ${res.status}`);
    const data = await res.json();
    const results = (data.items || []).filter((i) => /^https:\/\//i.test(i.link)).map((i, n) => ({
        id: `g-${Buffer.from(i.link).toString('base64url').slice(-24)}-${n}`,
        title: String(i.title || 'Picture').slice(0, 200),
        creator: String(i.displayLink || 'Web').slice(0, 120),
        license: 'Reference only',
        source: 'Google Images',
        landing: /^https:\/\//i.test(i.image?.contextLink || '') ? i.image.contextLink : undefined,
        width: i.image?.width,
        height: i.image?.height,
        thumbSrc: /^https:\/\//i.test(i.image?.thumbnailLink || '') ? i.image.thumbnailLink : i.link,
        fullSrc: i.link,
    }));
    if (googleCache.size > 300) googleCache.delete(googleCache.keys().next().value);
    googleCache.set(query, { at: Date.now(), results });
    return results;
}

/** "mehndi entrance marigold flowers" -> itself, "entrance marigold flowers", "marigold flowers". */
function broader(query) {
    const words = query.split(' ').filter(Boolean);
    const out = [query];
    if (words.length > 3) out.push(words.slice(1).join(' '));
    if (words.length > 2) out.push(words.slice(-2).join(' '));
    return [...new Set(out)].slice(0, 3);
}

/** Pictures of one piece of the kit. */
async function picturesFor(query) {
    query = clean(query, 70).toLowerCase();
    if (query.length < 2) return { from: 'none', pictures: [] };
    if (process.env.NODE_ENV === 'test') return { from: 'none', pictures: [] };
    let list = [];
    let from = 'openverse';
    if (googleOn()) {
        try {
            list = await google(query);
            from = 'google';
        } catch (err) {
            console.warn('[design kit] Google image search failed, using Openverse:', err.message);
        }
    }
    let unavailable = false;
    if (!list.length) {
        // Openverse's collection is small, so a specific search often finds
        // nothing: the wider searches run at the same time and fill in, in
        // order. Openverse can be slow or down, so each gets a time limit.
        const results = await Promise.allSettled(broader(query).map((q) => openverse(q, 1, { timeoutMs: PICTURE_WAIT_MS })));
        const seen = new Set();
        for (const r of results) {
            for (const pic of r.status === 'fulfilled' ? r.value : []) {
                if (!seen.has(pic.id)) { seen.add(pic.id); list.push(pic); }
            }
        }
        if (!list.length) {
            // Openverse refused (it often does from cloud hosts) or had nothing: Wikimedia Commons.
            const wm = await Promise.allSettled(broader(query).map((q) => wikimedia(q, { timeoutMs: PICTURE_WAIT_MS })));
            for (const r of wm) {
                for (const pic of r.status === 'fulfilled' ? r.value : []) {
                    if (!seen.has(pic.id)) { seen.add(pic.id); list.push(pic); }
                }
            }
            if (list.length) from = 'wikimedia';
            unavailable = !list.length && [...results, ...wm].every((r) => r.status === 'rejected');
        }
    }
    return {
        from,
        unavailable, // the picture search failed (not "nothing found"): worth trying again
        pictures: list.slice(0, PER_PIECE).map((r) => ({ ...r, thumb: proxied(r.thumbSrc), full: proxied(r.fullSrc || r.thumbSrc), thumbSrc: undefined, fullSrc: undefined })),
    };
}

/**
 * A design kit: the AI's suggestions. Pictures for each piece are fetched
 * separately (picturesFor), so the suggestions show at once and each piece's
 * pictures appear as they arrive.
 */
async function designKit(userId, { eventType = 'Wedding', theme = '', idea = '' } = {}) {
    const ev = clean(eventType, 40) || 'Wedding';
    const th = clean(theme, 60);
    const own = clean(idea, 200);
    const user = await User.findById(userId).select('locale').lean();
    const culture = cultureFor(user?.locale, ev);

    // The AI gets a fixed time; a slow answer falls back to the standard pieces.
    let kit;
    let timer;
    try {
        kit = await Promise.race([
            suggest(ev, th, own, culture),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${AI_WAIT_MS / 1000} s`)), AI_WAIT_MS); }),
        ]);
    } catch (err) {
        if (err.message !== 'too few pieces') console.warn('[design kit] AI suggestions unavailable:', err.message);
        kit = fallback(ev, th);
    } finally {
        clearTimeout(timer);
    }
    return { ...kit, eventType: ev, theme: th, pictureSource: googleOn() ? 'google' : 'openverse' };
}

module.exports = { designKit, picturesFor, fallback, broader };
