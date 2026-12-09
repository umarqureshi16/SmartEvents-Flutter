import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { createPortal } from 'react-dom';
import { Search, EyeOff, Eye, Trash2, Loader2, Calendar, Package, Palette, Star, X } from 'lucide-react';
import axios from '../../api/axios';
import { formatMoney } from '../../utils/money';
import API_BASE_URL from '../../apiConfig';

const TYPES = [
    { id: 'events', label: 'Events', icon: Calendar },
    { id: 'services', label: 'Packages', icon: Package },
    { id: 'designs', label: 'Designs', icon: Palette },
    { id: 'reviews', label: 'Reviews', icon: Star },
];
const field = 'bg-surface-2 border border-border rounded-xl px-3 py-2 text-xs text-fg outline-none focus:border-brand';
const imgSrc = (s) => (s && s.startsWith('/api/v1/') ? API_BASE_URL + s.slice('/api/v1'.length) : s);

/**
 * Everything vendors and organizers publish: search it, hide a listing from
 * the public with a reason (the owner is told), restore it, or remove an
 * abusive review. Every action is written to the audit log.
 */
export default function ContentModeration() {
    const [type, setType] = useState('events');
    const [q, setQ] = useState('');
    const [status, setStatus] = useState('all');
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [acting, setActing] = useState(null); // { item, action }
    const [busy, setBusy] = useState(false);

    const load = useCallback(async (p = 1) => {
        setData(null);
        try {
            const res = await axios.get('/admin/content', { params: { type, q: q || undefined, status, page: p } });
            setData(res.data.data);
            setPage(p);
        } catch {
            toast.error('Could not load listings.');
            setData({ items: [], total: 0, pages: 1 });
        }
    }, [type, q, status]);
    useEffect(() => { load(1); }, [type, status]); // eslint-disable-line react-hooks/exhaustive-deps

    const run = async (item, action, reason) => {
        setBusy(true);
        try {
            await axios.put(`/admin/content/${item.type}/${item.id}`, { action, reason });
            toast.success(action === 'hide' ? 'Hidden from the public. The owner was told why.' : action === 'restore' ? 'Visible again.' : 'Review removed.');
            setActing(null);
            await load(page);
        } catch (err) {
            toast.error(err.response?.data?.message || 'That did not go through.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className="bg-surface border border-border rounded-3xl p-4 sm:p-6 space-y-4" aria-label="Content moderation">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                    <h3 className="text-lg font-black text-fg">Content</h3>
                    <p className="text-xs text-muted">Hide misleading or abusive listings from the public. Owners are notified with your reason.</p>
                </div>
                <div className="flex gap-1 bg-surface-2 p-1 rounded-full max-w-full overflow-x-auto [scrollbar-width:none] self-start" role="tablist" aria-label="Content type">
                    {TYPES.map(({ id, label, icon: Icon }) => (
                        <button key={id} type="button" role="tab" aria-selected={type === id} onClick={() => setType(id)}
                            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 ${type === id ? 'bg-brand text-white' : 'text-muted hover:text-fg'}`}>
                            <Icon size={12} aria-hidden="true" />{label}
                        </button>
                    ))}
                </div>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); load(1); }} className="flex flex-wrap gap-2">
                <label className="relative flex-1 min-w-[12rem]">
                    <span className="sr-only">Search</span>
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={type === 'reviews' ? 'Words in the review' : 'Title or place'} className={`${field} w-full pl-8`} />
                </label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Visibility" className={field}>
                    <option value="all">All</option><option value="visible">Visible</option><option value="hidden">Hidden</option>
                </select>
                <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold">Search</button>
            </form>

            {!data ? (
                <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-16 rounded-2xl bg-surface-2 animate-pulse" />)}</div>
            ) : data.items.length === 0 ? (
                <p className="text-sm text-muted text-center py-10">Nothing found.</p>
            ) : (
                <ul className="divide-y divide-border">
                    {data.items.map((it) => (
                        <li key={it.id} className={`py-3 flex flex-col sm:flex-row sm:items-center gap-3 ${it.hidden ? 'opacity-80' : ''}`}>
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                                {it.image ? <img src={imgSrc(it.image)} alt="" className="w-14 h-14 rounded-xl object-cover shrink-0 bg-surface-2" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                                    : <span className="w-14 h-14 rounded-xl bg-surface-2 grid place-items-center text-muted shrink-0">{React.createElement(TYPES.find((t) => t.id === it.type)?.icon || Calendar, { size: 18 })}</span>}
                                <div className="min-w-0">
                                    <p className="font-bold text-fg text-sm truncate" title={it.title}>{it.title}</p>
                                    {it.subtitle && <p className={`text-xs text-muted ${it.type === 'reviews' ? 'line-clamp-2' : 'truncate'}`} title={it.subtitle}>{it.subtitle}</p>}
                                    <p className="text-[11px] text-muted truncate" title={[it.owner?.name, it.owner?.email].filter(Boolean).join(' · ')}>
                                        {it.owner?.name || 'Unknown'}{it.owner?.email ? ` · ${it.owner.email}` : ''}{it.price != null ? ` · ${formatMoney(it.price)}` : ''} · added {new Date(it.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                                    </p>
                                    {it.hidden && <p className="text-[11px] text-rose-500 font-bold mt-0.5">Hidden: {it.moderation?.reason}</p>}
                                </div>
                            </div>
                            <div className="flex gap-2 shrink-0 sm:justify-end">
                                {it.hidden ? (
                                    <button type="button" onClick={() => run(it, 'restore')} disabled={busy} className="px-3 py-1.5 rounded-lg border border-border text-xs font-bold flex items-center gap-1.5 hover:border-success hover:text-success"><Eye size={13} aria-hidden="true" />Restore</button>
                                ) : (
                                    <button type="button" onClick={() => setActing({ item: it, action: 'hide' })} className="px-3 py-1.5 rounded-lg border border-border text-xs font-bold flex items-center gap-1.5 hover:border-amber-500 hover:text-amber-600"><EyeOff size={13} aria-hidden="true" />Hide</button>
                                )}
                                {it.type === 'reviews' && (
                                    <button type="button" onClick={() => setActing({ item: it, action: 'delete' })} className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-bold flex items-center gap-1.5 hover:bg-rose-500/10"><Trash2 size={13} aria-hidden="true" />Remove</button>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {data && data.pages > 1 && (
                <div className="flex items-center justify-between text-xs text-muted">
                    <span>{data.total} listings · page {data.page} of {data.pages}</span>
                    <span className="flex gap-2">
                        <button type="button" disabled={page <= 1} onClick={() => load(page - 1)} className="px-3 py-1.5 rounded-lg border border-border font-bold disabled:opacity-40">Previous</button>
                        <button type="button" disabled={page >= data.pages} onClick={() => load(page + 1)} className="px-3 py-1.5 rounded-lg border border-border font-bold disabled:opacity-40">Next</button>
                    </span>
                </div>
            )}
            {acting && <ReasonDialog acting={acting} busy={busy} onCancel={() => setActing(null)} onSubmit={(reason) => run(acting.item, acting.action, reason)} />}
        </section>
    );
}

function ReasonDialog({ acting, busy, onCancel, onSubmit }) {
    const [reason, setReason] = useState('');
    const del = acting.action === 'delete';
    return createPortal(
        <div className="fixed inset-0 z-[1000] bg-black/60 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={del ? 'Remove review' : 'Hide listing'}>
            <form onSubmit={(e) => { e.preventDefault(); onSubmit(reason.trim()); }} className="bg-surface border border-border rounded-3xl p-5 w-full max-w-md space-y-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="font-black text-fg">{del ? 'Remove this review?' : 'Hide this listing?'}</p>
                        <p className="text-xs text-muted truncate">{acting.item.title}</p>
                    </div>
                    <button type="button" onClick={onCancel} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full hover:bg-fg/10 shrink-0"><X size={15} /></button>
                </div>
                <label className="block">
                    <span className="text-xs font-bold text-fg">Reason (the owner sees this)</span>
                    <textarea autoFocus rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Photos do not match the venue" className="mt-1 w-full bg-surface-2 border border-border rounded-xl px-3 py-2 text-sm text-fg outline-none focus:border-brand resize-none" />
                </label>
                <p className="text-[11px] text-muted">{del ? 'The review is deleted and the vendor\'s rating is recalculated.' : 'It disappears from search, the marketplace and profiles, and cannot be booked. You can restore it any time.'}</p>
                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl border border-border text-xs font-bold text-muted hover:text-fg">Cancel</button>
                    <button type="submit" disabled={busy || reason.trim().length < 5} className={`px-4 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 ${del ? 'bg-rose-500' : 'bg-amber-500'}`}>
                        {busy && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}{del ? 'Remove review' : 'Hide listing'}
                    </button>
                </div>
            </form>
        </div>,
        document.body,
    );
}
