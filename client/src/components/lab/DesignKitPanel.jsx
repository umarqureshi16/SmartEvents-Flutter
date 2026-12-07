import React, { useState } from 'react';
import { Sparkles, Loader2, Copy, Lightbulb, RotateCw } from 'lucide-react';
import { toast } from 'react-hot-toast';
import axios from '../../api/axios';

const FAILED = 'failed';

const EVENTS = ['Mehndi', 'Nikah', 'Baraat', 'Walima', 'Wedding', 'Birthday', 'Engagement', 'Corporate', 'Conference'];

/**
 * The AI design kit. The AI does not design: it suggests the pieces to build
 * for a theme (backdrop, entrance, centrepiece...), a palette and tips, and
 * finds pictures of each piece. The designer drags those pictures onto the
 * canvas and builds their own design from them.
 */
export default function DesignKitPanel({ initial, PictureCard, pinned, onPin, onAdd, onBroken, broken }) {
    const [eventType, setEventType] = useState(initial?.eventType && EVENTS.includes(initial.eventType) ? initial.eventType : 'Mehndi');
    const [theme, setTheme] = useState(initial?.theme || '');
    const [idea, setIdea] = useState('');
    const [kit, setKit] = useState(null);
    const [loading, setLoading] = useState(false);
    // Pictures per piece, keyed by its search; undefined while loading.
    const [pictures, setPictures] = useState({});

    // FAILED marks a piece whose picture search did not answer (not "nothing found").
    const loadPictures = (q) => {
        setPictures((m) => ({ ...m, [q]: undefined }));
        axios.get('/designs/kit/pictures', { params: { q } })
            .then((r) => setPictures((m) => ({ ...m, [q]: r.data.data.unavailable ? FAILED : r.data.data.pictures })))
            .catch(() => setPictures((m) => ({ ...m, [q]: FAILED })));
    };

    const build = async (e) => {
        e?.preventDefault();
        setLoading(true);
        try {
            const res = await axios.post('/designs/kit', { eventType, theme: theme.trim() || undefined, idea: idea.trim() || undefined });
            const k = res.data.data;
            setKit(k);
            setPictures({});
            // Each piece's pictures load on their own, so the suggestions show at once.
            k.pieces.forEach((p) => loadPictures(p.query));
        } catch (err) {
            toast.error(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not make the kit. Try again.');
        } finally {
            setLoading(false);
        }
    };

    const copy = (hex) => {
        navigator.clipboard?.writeText(hex).then(() => toast.success(`${hex} copied`), () => {});
    };
    const field = 'w-full bg-surface-2 border border-border rounded-lg px-2.5 py-1.5 text-xs text-fg placeholder:text-muted outline-none focus:border-brand';

    return (
        <div className="flex flex-col h-full min-h-0">
            <form onSubmit={build} className="space-y-2 pb-3 border-b border-border">
                <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                        <span className="text-[10px] font-bold text-muted">Event</span>
                        <select value={eventType} onChange={(e) => setEventType(e.target.value)} className={field}>{EVENTS.map((x) => <option key={x}>{x}</option>)}</select>
                    </label>
                    <label className="block">
                        <span className="text-[10px] font-bold text-muted">Theme</span>
                        <input value={theme} onChange={(e) => setTheme(e.target.value)} maxLength={60} placeholder="e.g. Mughal royal" className={field} />
                    </label>
                </div>
                <label className="block">
                    <span className="text-[10px] font-bold text-muted">Your idea (optional)</span>
                    <input value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={200} placeholder="e.g. outdoor, swings, lots of marigold" className={field} />
                </label>
                <button type="submit" disabled={loading} className="w-full py-2 rounded-lg bg-brand text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60">
                    {loading ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                    {kit ? 'Suggest again' : 'Suggest pieces and pictures'}
                </button>
                <p className="text-[10px] text-muted leading-snug">The AI only suggests. Drag the pictures onto the canvas as reference pieces and build your own design.</p>
            </form>

            <div className="flex-1 min-h-0 overflow-y-auto pt-3 space-y-4 pr-1">
                {loading && !kit && <div className="grid grid-cols-2 gap-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="aspect-[4/3] rounded-xl bg-surface-2 animate-pulse" />)}</div>}
                {!kit && !loading && (
                    <p className="text-xs text-muted text-center py-6 px-2">Choose the event and a theme. You get the pieces a decorator would build for it, its colours, and pictures of each piece.</p>
                )}
                {kit && (
                    <>
                        <section aria-label="The look" className="space-y-2">
                            {kit.summary && <p className="text-xs text-fg leading-snug">{kit.summary}</p>}
                            <div className="flex gap-1.5">
                                {kit.palette.map((c) => (
                                    <button key={c} type="button" onClick={() => copy(c)} title={`Copy ${c}`} aria-label={`Copy colour ${c}`}
                                        className="flex-1 h-8 rounded-md border border-border grid place-items-end justify-items-end p-0.5" style={{ background: c }}>
                                        <Copy size={9} className="text-white mix-blend-difference" aria-hidden="true" />
                                    </button>
                                ))}
                            </div>
                            {kit.tips?.length > 0 && (
                                <ul className="space-y-1">
                                    {kit.tips.map((t) => <li key={t} className="text-[11px] text-muted flex gap-1.5"><Lightbulb size={11} className="shrink-0 mt-0.5 text-warning" aria-hidden="true" />{t}</li>)}
                                </ul>
                            )}
                        </section>
                        {kit.pieces.map((p) => {
                            const all = pictures[p.query];
                            const pics = (Array.isArray(all) ? all : []).filter((r) => !broken.has(r.id));
                            return (
                                <section key={p.name} aria-label={p.name}>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-fg">{p.name}</p>
                                    <p className="text-[11px] text-muted leading-snug mb-2">{p.tip}</p>
                                    {!all ? (
                                        <div className="grid grid-cols-2 gap-2">{[0, 1].map((i) => <div key={i} className="aspect-[4/3] rounded-xl bg-surface-2 animate-pulse" />)}</div>
                                    ) : all === FAILED ? (
                                        <p className="text-[11px] text-muted flex flex-wrap items-center gap-x-2">
                                            The picture search is busy right now.
                                            <button type="button" onClick={() => loadPictures(p.query)} className="inline-flex items-center gap-1 font-bold text-brand hover:underline">
                                                <RotateCw size={11} aria-hidden="true" />Try again
                                            </button>
                                        </p>
                                    ) : pics.length ? (
                                        <div className="grid grid-cols-2 gap-2">{pics.map((r) => <PictureCard key={r.id} r={r} pinned={pinned(r)} onPin={onPin} onAdd={onAdd} onBroken={onBroken} />)}</div>
                                    ) : <p className="text-[11px] text-muted italic">No pictures found for this piece. Try the Search tab with other words.</p>}
                                </section>
                            );
                        })}
                        <p className="text-[10px] text-muted leading-snug">
                            {kit.pictureSource === 'google'
                                ? 'Pictures come from Google Images and belong to their owners: use them as reference while you design, and do not publish them as your own work.'
                                : 'Pictures are openly licensed photos from Openverse and Wikimedia Commons; each links to its creator and licence. Credit them if you publish a design built from them.'}
                            {kit.source === 'template' && ' (The AI was unavailable, so a standard set of pieces is shown.)'}
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}
