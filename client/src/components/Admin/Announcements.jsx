import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { Megaphone, Send, Loader2, Users } from 'lucide-react';
import axios from '../../api/axios';
import { useConfirm } from '../ui';

const AUDIENCES = [
    { id: 'all', label: 'Everyone' },
    { id: 'customer', label: 'Organizers' },
    { id: 'provider', label: 'Vendors' },
    { id: 'admin', label: 'Admins' },
];
const field = 'w-full bg-surface-2 border border-border rounded-xl px-3 py-2 text-sm text-fg placeholder:text-muted outline-none focus:border-brand';

/** Send a notice to everyone or one group; it arrives as a notification at once. */
export default function Announcements() {
    const confirm = useConfirm();
    const [form, setForm] = useState({ title: '', message: '', audience: 'all' });
    const [sending, setSending] = useState(false);
    const [history, setHistory] = useState(null);

    const load = useCallback(() => {
        axios.get('/admin/announcements').then((r) => setHistory(r.data.data)).catch(() => setHistory([]));
    }, []);
    useEffect(() => { load(); }, [load]);

    const send = async (e) => {
        e.preventDefault();
        const who = AUDIENCES.find((a) => a.id === form.audience).label.toLowerCase();
        if (!(await confirm({ title: `Send to ${who}?`, message: `"${form.title}" arrives as a notification for ${who} right away. It cannot be unsent.`, confirmLabel: 'Send' }))) return;
        setSending(true);
        try {
            const res = await axios.post('/admin/announcements', form);
            toast.success(`Sent to ${res.data.data.recipients} accounts.`);
            setForm({ title: '', message: '', audience: form.audience });
            load();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not send the announcement.');
        } finally {
            setSending(false);
        }
    };

    const valid = form.title.trim().length >= 3 && form.message.trim().length >= 5;

    return (
        <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start" aria-label="Announcements">
            <form onSubmit={send} className="bg-surface border border-border rounded-3xl p-4 sm:p-6 space-y-3">
                <h3 className="text-lg font-black text-fg flex items-center gap-2"><Megaphone size={18} className="text-brand" aria-hidden="true" />New announcement</h3>
                <div>
                    <span className="text-xs font-bold text-fg block mb-1">Send to</span>
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Audience">
                        {AUDIENCES.map((a) => (
                            <button key={a.id} type="button" role="radio" aria-checked={form.audience === a.id} onClick={() => setForm({ ...form, audience: a.id })}
                                className={`px-3 py-1.5 rounded-full text-xs font-bold border ${form.audience === a.id ? 'bg-brand text-white border-brand' : 'border-border text-muted hover:text-fg'}`}>
                                {a.label}
                            </button>
                        ))}
                    </div>
                </div>
                <label className="block">
                    <span className="text-xs font-bold text-fg">Title</span>
                    <input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Scheduled maintenance tonight" className={`${field} mt-1`} />
                </label>
                <label className="block">
                    <span className="text-xs font-bold text-fg">Message <span className="font-normal text-muted">({form.message.length}/1000)</span></span>
                    <textarea rows={5} maxLength={1000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="What should people know?" className={`${field} mt-1 resize-y`} />
                </label>
                <button type="submit" disabled={!valid || sending} className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50">
                    {sending ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}Send announcement
                </button>
            </form>
            <div className="bg-surface border border-border rounded-3xl p-4 sm:p-6 space-y-3 min-w-0">
                <h3 className="text-lg font-black text-fg">Sent</h3>
                {history === null ? (
                    <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-16 rounded-2xl bg-surface-2 animate-pulse" />)}</div>
                ) : history.length === 0 ? (
                    <p className="text-sm text-muted py-6 text-center">No announcements yet.</p>
                ) : (
                    <ul className="space-y-2 max-h-[28rem] overflow-y-auto pr-1">
                        {history.map((a) => (
                            <li key={a._id} className="rounded-2xl bg-surface-2 p-3 space-y-1">
                                <div className="flex items-start justify-between gap-3">
                                    <p className="font-bold text-fg text-sm min-w-0 break-words">{a.title}</p>
                                    <span className="text-[10px] text-muted shrink-0">{new Date(a.createdAt).toLocaleString()}</span>
                                </div>
                                <p className="text-xs text-muted whitespace-pre-wrap break-words">{a.message}</p>
                                <p className="text-[11px] text-muted flex items-center gap-1"><Users size={11} aria-hidden="true" />{AUDIENCES.find((x) => x.id === a.audience)?.label} · {a.recipients} accounts · by {a.sentBy?.name || 'an admin'}</p>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}
