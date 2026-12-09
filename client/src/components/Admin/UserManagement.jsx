import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { createPortal } from 'react-dom';
import { toast } from 'react-hot-toast';
import { Search, Download, Eye, ShieldCheck, BadgeCheck, Loader2, X, Mail, Calendar, Package, Star, AlertTriangle, Briefcase, UserPlus, KeyRound } from 'lucide-react';
import axios from '../../api/axios';
import { useConfirm, Modal, PasswordField } from '../ui';
import PasswordChecklist from '../ui/PasswordChecklist';
import { isStrongPassword } from '../../utils/passwordPolicy';
import { formatMoney } from '../../utils/money';

const ROLES = ['customer', 'provider', 'admin', 'superadmin'];
const ROLE_LABEL = { customer: 'Organizer', provider: 'Vendor', admin: 'Admin', superadmin: 'Super admin' };
const STATUS_TONE = { active: 'bg-success/15 text-success', restricted: 'bg-amber-500/15 text-amber-600', banned: 'bg-rose-500/15 text-rose-600' };
const elevated = (r) => r === 'admin' || r === 'superadmin';
const field = 'bg-surface-2 border border-border rounded-xl px-3 py-2 text-xs text-fg outline-none focus:border-brand';

/**
 * Every account on the platform: filter by role and status, search, open one
 * account's full picture, and change role, status or vendor verification.
 * Admins manage organizers and vendors; only a super admin can change admin
 * accounts (the server enforces this too).
 */
export default function UserManagement() {
    const me = useSelector((s) => s.auth.user);
    const meId = String(me?._id || me?.id || '');
    const isSuper = me?.role === 'superadmin';
    const confirm = useConfirm();
    const [users, setUsers] = useState(null);
    const [q, setQ] = useState('');
    const [role, setRole] = useState('all');
    const [status, setStatus] = useState('all');
    const [busy, setBusy] = useState(null);
    const [openId, setOpenId] = useState(null);
    const [creating, setCreating] = useState(false);
    // Super Admin: the account whose password is being set.
    const [pwFor, setPwFor] = useState(null);

    const load = useCallback(async () => {
        try {
            const res = await axios.get('/admin/users');
            setUsers(res.data.data || []);
        } catch {
            toast.error('Could not load the accounts.');
            setUsers([]);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const shown = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (users || []).filter((u) => (role === 'all' || u.role === role)
            && (status === 'all' || (u.status || 'active') === status)
            && (!s || `${u.name} ${u.email}`.toLowerCase().includes(s)));
    }, [users, q, role, status]);

    const counts = useMemo(() => Object.fromEntries(ROLES.map((r) => [r, (users || []).filter((u) => u.role === r).length])), [users]);
    const canManage = (u) => String(u._id) !== meId && (isSuper || !elevated(u.role));

    const act = async (u, fn, ok) => {
        setBusy(u._id);
        try {
            await fn();
            toast.success(ok);
            await load();
        } catch (err) {
            const r = err.response;
            // Say why: the server's reason, or what stopped the request on the way.
            toast.error(r?.data?.message
                || (r ? `That change did not go through (error ${r.status}). Reload the page and try again.` : 'Cannot reach the server. Check your connection and try again.'));
        } finally {
            setBusy(null);
        }
    };
    const changeRole = async (u, next) => {
        if (next === u.role) return;
        if (elevated(next) && !(await confirm({ title: `Make ${u.name} ${ROLE_LABEL[next].toLowerCase()}?`, message: 'Admin accounts can manage users, content and disputes. This is recorded in the audit log.', confirmLabel: 'Change role' }))) return;
        act(u, () => axios.put(`/admin/users/${u._id}/role`, { role: next }), `${u.name} is now ${ROLE_LABEL[next].toLowerCase()}.`);
    };
    const changeStatus = async (u, next) => {
        if (next === (u.status || 'active')) return;
        if (next !== 'active' && !(await confirm({ title: `${next === 'banned' ? 'Ban' : 'Restrict'} ${u.name}?`, message: next === 'banned' ? 'They will be signed out and cannot sign in again until reinstated.' : 'They can sign in but cannot make or accept offers until reinstated.', confirmLabel: next === 'banned' ? 'Ban account' : 'Restrict', tone: 'danger' }))) return;
        act(u, () => axios.put(`/admin/users/${u._id}/ban`, { status: next }), `${u.name} is now ${next}.`);
    };
    const toggleVerify = (u) => act(u, () => axios.put(`/admin/users/${u._id}/verify`, { verified: !u.businessDetails?.verified }), u.businessDetails?.verified ? 'Verification removed.' : 'Vendor verified.');

    const exportCsv = () => {
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const rows = [['Name', 'Email', 'Role', 'Status', 'Verified', 'Created'], ...shown.map((u) => [u.name, u.email, ROLE_LABEL[u.role] || u.role, u.status || 'active', u.businessDetails?.verified ? 'yes' : '', new Date(u.createdAt).toISOString().slice(0, 10)])];
        const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' }));
        const a = document.createElement('a'); a.href = url; a.download = 'smartevents-accounts.csv'; a.click(); URL.revokeObjectURL(url);
        toast.success(`Exported ${shown.length} accounts.`);
    };

    return (
        <section className="bg-surface border border-border rounded-3xl p-4 sm:p-6 space-y-4" aria-label="Accounts">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                    <h3 className="text-lg font-black text-fg">Accounts</h3>
                    <p className="text-xs text-muted">{users ? `${users.length} accounts · ${counts.customer} organizers · ${counts.provider} vendors · ${counts.admin + counts.superadmin} admins` : 'Loading…'}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <label className="relative flex-1 min-w-[12rem]">
                        <span className="sr-only">Search accounts</span>
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" className={`${field} w-full pl-8`} />
                    </label>
                    <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role" className={field}>
                        <option value="all">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                    <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className={field}>
                        <option value="all">Any status</option><option value="active">Active</option><option value="restricted">Restricted</option><option value="banned">Banned</option>
                    </select>
                    <button type="button" onClick={exportCsv} disabled={!shown.length} className={`${field} font-bold flex items-center gap-1.5 hover:border-brand disabled:opacity-50`}><Download size={13} aria-hidden="true" />CSV</button>
                    {isSuper && <button type="button" onClick={() => setCreating(true)} className="bg-brand hover:bg-brand-hover text-white rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5"><UserPlus size={13} aria-hidden="true" />New account</button>}
                </div>
            </div>

            {users === null ? (
                <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-14 rounded-2xl bg-surface-2 animate-pulse" />)}</div>
            ) : shown.length === 0 ? (
                <p className="text-sm text-muted text-center py-10">No accounts match these filters.</p>
            ) : (
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                    <table className="min-w-full text-left text-xs">
                        <thead>
                            <tr className="text-[10px] uppercase tracking-wider text-muted border-b border-border">
                                <th className="py-2.5 px-4 font-bold">Account</th>
                                <th className="py-2.5 px-3 font-bold">Role</th>
                                <th className="py-2.5 px-3 font-bold">Status</th>
                                <th className="py-2.5 px-3 font-bold hidden md:table-cell">Joined</th>
                                <th className="py-2.5 px-4 font-bold text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {shown.map((u) => {
                                const manage = canManage(u);
                                const st = u.status || 'active';
                                return (
                                    <tr key={u._id} className="hover:bg-surface-2/60">
                                        <td className="py-2.5 px-4 max-w-[16rem]">
                                            <button type="button" onClick={() => setOpenId(u._id)} className="flex items-center gap-2.5 text-left min-w-0 w-full">
                                                <span className="w-8 h-8 rounded-full bg-brand/15 text-brand grid place-items-center font-black shrink-0">{(u.name || '?').charAt(0).toUpperCase()}</span>
                                                <span className="min-w-0">
                                                    <span className="block font-bold text-fg truncate" title={u.name}>{u.name}{String(u._id) === meId && <span className="text-muted font-normal"> (you)</span>}</span>
                                                    <span className="block text-[11px] text-muted truncate" title={u.email}>{u.email}</span>
                                                </span>
                                            </button>
                                        </td>
                                        <td className="py-2.5 px-3">
                                            <select value={u.role} disabled={!manage || busy === u._id} onChange={(e) => changeRole(u, e.target.value)} aria-label={`Role of ${u.name}`}
                                                className="bg-surface-2 border border-border rounded-lg px-2 py-1 text-[11px] font-bold text-fg disabled:opacity-60">
                                                {ROLES.map((r) => <option key={r} value={r} disabled={r === 'superadmin' || (!isSuper && elevated(r))}>{ROLE_LABEL[r]}</option>)}
                                            </select>
                                            {u.role === 'provider' && u.businessDetails?.verified && <BadgeCheck size={14} className="inline ml-1 text-success" aria-label="Verified vendor" />}
                                        </td>
                                        <td className="py-2.5 px-3">
                                            <select value={st} disabled={!manage || busy === u._id} onChange={(e) => changeStatus(u, e.target.value)} aria-label={`Status of ${u.name}`}
                                                className={`rounded-lg px-2 py-1 text-[11px] font-bold border-0 disabled:opacity-60 ${STATUS_TONE[st] || STATUS_TONE.active}`}>
                                                <option value="active">Active</option><option value="restricted">Restricted</option><option value="banned">Banned</option>
                                            </select>
                                        </td>
                                        <td className="py-2.5 px-3 text-muted hidden md:table-cell whitespace-nowrap">{new Date(u.createdAt).toLocaleDateString()}</td>
                                        <td className="py-2.5 px-4">
                                            <div className="flex justify-end gap-1.5">
                                                {u.role === 'provider' && manage && (
                                                    <button type="button" onClick={() => toggleVerify(u)} disabled={busy === u._id}
                                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${u.businessDetails?.verified ? 'border border-border text-muted hover:text-fg' : 'bg-success/15 text-success hover:bg-success/25'}`}>
                                                        {u.businessDetails?.verified ? 'Unverify' : 'Verify'}
                                                    </button>
                                                )}
                                                {isSuper && manage && u.role !== 'superadmin' && (
                                                    <button type="button" onClick={() => setPwFor(u)} aria-label={`Set password for ${u.name}`} title="Set password"
                                                        className="w-7 h-7 grid place-items-center rounded-lg border border-border text-muted hover:text-fg"><KeyRound size={14} /></button>
                                                )}
                                                <button type="button" onClick={() => setOpenId(u._id)} aria-label={`Details of ${u.name}`} className="w-7 h-7 grid place-items-center rounded-lg border border-border text-muted hover:text-fg"><Eye size={14} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {creating && <CreateAccount onClose={() => setCreating(false)} onCreated={load} />}
            {!isSuper && <p className="text-[11px] text-muted flex items-center gap-1.5"><ShieldCheck size={12} aria-hidden="true" /> Admin and super admin accounts can only be changed by a super admin.</p>}
            {openId && <UserDetail id={openId} onClose={() => setOpenId(null)}
                onSetPassword={isSuper && openId !== meId ? (u) => { setOpenId(null); setPwFor(u); } : null} />}
            {pwFor && <SetPassword user={pwFor} onClose={() => setPwFor(null)} />}
        </section>
    );
}

function Stat({ icon: Icon, label, value }) {
    return (
        <div className="rounded-2xl bg-surface-2 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted flex items-center gap-1"><Icon size={11} aria-hidden="true" />{label}</p>
            <p className="text-lg font-black text-fg">{value}</p>
        </div>
    );
}

/** One account's full picture in a side panel. */
function UserDetail({ id, onClose, onSetPassword }) {
    const [d, setD] = useState(null);
    useEffect(() => {
        let live = true;
        axios.get(`/admin/users/${id}`).then((r) => live && setD(r.data.data)).catch(() => { toast.error('Could not load this account.'); onClose(); });
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => { live = false; window.removeEventListener('keydown', onKey); };
    }, [id, onClose]);

    const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);

    // At the document root, so the floating navbar and chat button stay underneath.
    return createPortal(
        <div className="fixed inset-0 z-[1000]" role="dialog" aria-modal="true" aria-label="Account details">
            <div className="absolute inset-0 bg-black/50" onClick={onClose} />
            <aside className="absolute inset-y-0 right-0 w-full max-w-md bg-surface border-l border-border shadow-2xl overflow-y-auto">
                <div className="sticky top-0 bg-surface/95 backdrop-blur border-b border-border px-5 py-4 flex items-center justify-between gap-3">
                    <h3 className="font-black text-fg">Account details</h3>
                    <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-full hover:bg-fg/10"><X size={16} /></button>
                </div>
                {!d ? (
                    <div className="p-10 grid place-items-center text-muted"><Loader2 className="animate-spin" aria-hidden="true" /></div>
                ) : (
                    <div className="p-5 space-y-5 text-sm">
                        <div className="flex items-center gap-3">
                            <span className="w-14 h-14 rounded-full bg-brand text-white grid place-items-center text-xl font-black shrink-0">{d.user.name?.charAt(0).toUpperCase()}</span>
                            <div className="min-w-0">
                                <p className="font-black text-fg text-base truncate">{d.user.name}</p>
                                <p className="text-xs text-muted flex items-center gap-1 truncate"><Mail size={11} aria-hidden="true" />{d.user.email}</p>
                                <p className="text-[11px] mt-1 flex flex-wrap gap-1.5">
                                    <span className="px-2 py-0.5 rounded-full bg-brand/15 text-brand font-bold">{ROLE_LABEL[d.user.role] || d.user.role}</span>
                                    <span className={`px-2 py-0.5 rounded-full font-bold ${STATUS_TONE[d.user.status || 'active']}`}>{d.user.status || 'active'}</span>
                                    {d.user.isEmailVerified && <span className="px-2 py-0.5 rounded-full bg-surface-2 text-muted font-bold">email verified</span>}
                                </p>
                            </div>
                        </div>
                        {d.vendorProfile && (
                            <div className="rounded-2xl border border-border p-3 text-xs space-y-0.5">
                                <p className="font-bold text-fg flex items-center gap-1.5"><Briefcase size={12} aria-hidden="true" />{d.vendorProfile.businessName}</p>
                                <p className="text-muted">{[d.vendorProfile.category, d.vendorProfile.location].filter(Boolean).join(' · ')}</p>
                                {d.user.trustScore != null && <p className="text-muted">Trust score <b className="text-fg">{d.user.trustScore}</b></p>}
                            </div>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                            <Stat icon={Calendar} label="Bookings made" value={sum(d.counts.bookingsAsCustomer)} />
                            <Stat icon={Briefcase} label="Bookings received" value={sum(d.counts.bookingsAsVendor)} />
                            <Stat icon={Calendar} label="Events listed" value={d.counts.events} />
                            <Stat icon={Package} label="Packages" value={d.counts.services} />
                            <Stat icon={Star} label="Reviews written" value={d.counts.reviews} />
                            <Stat icon={AlertTriangle} label="Open disputes" value={d.counts.openDisputes} />
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Recent bookings</p>
                            {d.recentBookings.length === 0 ? <p className="text-xs text-muted">No bookings yet.</p> : (
                                <ul className="space-y-1.5">
                                    {d.recentBookings.map((b) => (
                                        <li key={b.id} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2 text-xs">
                                            <span className="min-w-0">
                                                <span className="block font-bold text-fg truncate">{b.title}</span>
                                                <span className="block text-muted truncate">{b.customer} → {b.vendor}</span>
                                            </span>
                                            <span className="text-right shrink-0">
                                                <span className="block font-bold text-fg">{formatMoney(b.price)}</span>
                                                <span className="block text-muted">{b.status}</span>
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        {onSetPassword && d.user.role !== 'superadmin' && (
                            <div className="rounded-2xl border border-border p-3 text-xs space-y-2">
                                <p className="font-bold text-fg flex items-center gap-1.5"><KeyRound size={12} aria-hidden="true" />Password</p>
                                <p className="text-muted">Passwords are stored scrambled, so nobody can read them, not even you. You can set a new one and tell {d.user.name} what it is.</p>
                                <button type="button" onClick={() => onSetPassword(d.user)} className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-hover text-white font-bold">Set a new password</button>
                            </div>
                        )}
                        <p className="text-[11px] text-muted">Joined {new Date(d.user.createdAt).toLocaleDateString()}{d.user.lastLogin ? ` · last signed in ${new Date(d.user.lastLogin).toLocaleString()}` : ''}</p>
                    </div>
                )}
            </aside>
        </div>,
        document.body,
    );
}

const CATEGORIES = [['catering', 'Catering & Dining'], ['venue', 'Venues & Ballrooms'], ['photography', 'Photography & Cinema'], ['music', 'Music, Stage & AV'], ['decoration', 'Decoration & Design'], ['makeup', 'Makeup & Styling']];
const input = 'w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-xs text-fg outline-none focus:border-brand';

/** Super Admin only: create an organizer, vendor or admin account that works at once. */
function CreateAccount({ onClose, onCreated }) {
    const [f, setF] = useState({ name: '', email: '', password: '', role: 'admin', category: 'catering' });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

    // Same rules as the server's createAccountSchema.
    const problem = f.name.trim().length < 2 ? 'Name must be at least 2 characters'
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? 'Invalid email address'
        : !isStrongPassword(f.password, { name: f.name, email: f.email }) ? 'The password does not meet every rule below.'
        : '';

    const submit = async (e) => {
        e.preventDefault();
        if (problem) return setError(problem);
        setSaving(true);
        setError('');
        try {
            const res = await axios.post('/super-admin/users', {
                name: f.name.trim(), email: f.email.trim(), password: f.password, role: f.role,
                ...(f.role === 'provider' ? { category: f.category } : {}),
            });
            toast.success(res.data.message || 'Account created.');
            onCreated();
            onClose();
        } catch (err) {
            const d = err.response?.data;
            setError(d?.errors?.[0]?.message || d?.message || 'Could not create the account.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal open onClose={onClose} title="New account" description="The account can sign in straight away; no email check is needed. Admins also need the admin access code to sign in.">
            <form onSubmit={submit} className="space-y-3" noValidate>
                <label className="block space-y-1"><span className="text-xs font-semibold text-fg">Role</span>
                    <select value={f.role} onChange={set('role')} className={input}>
                        <option value="admin">Admin</option><option value="provider">Vendor</option><option value="customer">Organizer</option>
                    </select>
                </label>
                {f.role === 'provider' && (
                    <label className="block space-y-1"><span className="text-xs font-semibold text-fg">Service category</span>
                        <select value={f.category} onChange={set('category')} className={input}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                    </label>
                )}
                <label className="block space-y-1"><span className="text-xs font-semibold text-fg">Full name</span>
                    <input value={f.name} onChange={set('name')} maxLength={50} autoComplete="off" className={input} />
                </label>
                <label className="block space-y-1"><span className="text-xs font-semibold text-fg">Email</span>
                    <input type="email" value={f.email} onChange={set('email')} autoComplete="off" className={input} />
                </label>
                <div className="space-y-1">
                    <label htmlFor="new-account-password" className="text-xs font-semibold text-fg">Password</label>
                    <PasswordField id="new-account-password" value={f.password} onChange={set('password')} autoComplete="new-password" className={input} />
                    <PasswordChecklist password={f.password} name={f.name} email={f.email} />
                </div>
                {error && <p role="alert" className="text-xs text-danger font-semibold">{error}</p>}
                <div className="flex justify-end gap-2 pt-1">
                    <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold border border-border text-fg hover:bg-fg/5">Cancel</button>
                    <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl text-xs font-bold bg-brand hover:bg-brand-hover text-white disabled:opacity-60 flex items-center gap-1.5">
                        {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}Create account
                    </button>
                </div>
            </form>
        </Modal>
    );
}

/** Super Admin only: replace someone's password. The old one can never be shown. */
function SetPassword({ user, onClose }) {
    const [password, setPassword] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const submit = async (e) => {
        e.preventDefault();
        if (!isStrongPassword(password, { name: user.name, email: user.email })) return setError('The password does not meet every rule below.');
        setSaving(true);
        setError('');
        try {
            const res = await axios.put(`/super-admin/users/${user._id}/password`, { password });
            toast.success(res.data.message || 'Password changed.');
            onClose();
        } catch (err) {
            const r = err.response;
            setError(r?.data?.message || (r ? `Could not change the password (error ${r.status}).` : 'Cannot reach the server.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal open onClose={onClose} title={`Set a password for ${user.name}`} description="Their current password stops working at once. Tell them the new one; they can change it later from their profile.">
            <form onSubmit={submit} className="space-y-3" noValidate>
                <p className="text-xs text-muted">{user.email}</p>
                <div className="space-y-1">
                    <label htmlFor="set-user-password" className="text-xs font-semibold text-fg">New password</label>
                    <PasswordField id="set-user-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={input} />
                    <PasswordChecklist password={password} name={user.name} email={user.email} />
                </div>
                {error && <p role="alert" className="text-xs text-danger font-semibold">{error}</p>}
                <div className="flex justify-end gap-2 pt-1">
                    <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold border border-border text-fg hover:bg-fg/5">Cancel</button>
                    <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl text-xs font-bold bg-brand hover:bg-brand-hover text-white disabled:opacity-60 flex items-center gap-1.5">
                        {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}Set password
                    </button>
                </div>
            </form>
        </Modal>
    );
}
