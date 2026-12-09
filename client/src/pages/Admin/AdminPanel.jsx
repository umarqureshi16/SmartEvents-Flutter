import React, { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, Users, Calendar, Banknote, AlertCircle, ScrollText, Megaphone, Layers } from 'lucide-react';
import { toast } from 'react-hot-toast';
import StatCard from '../../components/common/StatCard';
import DisputeResolutionCenter from '../../components/SuperAdmin/DisputeResolutionCenter';
import axios from '../../api/axios';
import BusinessOverview from '../../components/Admin/BusinessOverview';
import UserManagement from '../../components/Admin/UserManagement';
import ContentModeration from '../../components/Admin/ContentModeration';
import Announcements from '../../components/Admin/Announcements';

const TABS = [
    { id: 'business', label: 'Business', icon: Banknote },
    { id: 'users', label: 'Accounts', icon: Users },
    { id: 'content', label: 'Content', icon: Layers },
    { id: 'announcements', label: 'Announcements', icon: Megaphone },
    { id: 'disputes', label: 'Disputes', icon: AlertCircle },
    { id: 'audit', label: 'Audit log', icon: ScrollText },
];

/** Which tab a link opens: /admin/users, /admin/content (and the old /admin/events), /admin/announcements or ?tab=. */
function tabFromLocation(location) {
    const q = new URLSearchParams(location.search).get('tab');
    if (TABS.some((t) => t.id === q)) return q;
    if (location.pathname.endsWith('/content') || location.pathname.endsWith('/events')) return 'content';
    if (location.pathname.endsWith('/announcements')) return 'announcements';
    if (location.pathname.endsWith('/users')) return 'users';
    return 'business';
}

/** The admin console: business, accounts, content, announcements, disputes and the audit log. */
export default function AdminPanel() {
    const location = useLocation();
    const navigate = useNavigate();
    // The tab lives in the address, so links and the back button open the right one.
    const activeTab = tabFromLocation(location);
    const [stats, setStats] = useState({ totalUsers: '…', totalEvents: '…', totalBookings: '…' }); // '…' until loaded, not a false 0
    const [disputesList, setDisputesList] = useState([]);
    const [auditLogs, setAuditLogs] = useState(null);
    const [busyId, setBusyId] = useState(null);

    const setTab = (id) => navigate({ pathname: '/admin/users', search: `?tab=${id}` }, { replace: true });

    const load = useCallback(async () => {
        try {
            const [statsRes, disputesRes, logsRes] = await Promise.all([
                axios.get('/admin/stats'),
                axios.get('/admin/disputes'),
                axios.get('/admin/audit-logs'),
            ]);
            setStats(statsRes.data.data || {});
            setDisputesList(disputesRes.data.data || []);
            setAuditLogs(logsRes.data.data || []);
        } catch {
            toast.error('Could not load the admin console.');
            setStats({ totalUsers: '—', totalEvents: '—', totalBookings: '—' });
            setAuditLogs([]);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const resolveDispute = async (bookingId, resolution) => {
        setBusyId(bookingId);
        try {
            await axios.put(`/admin/bookings/${bookingId}/resolve-dispute`, { resolution });
            toast.success('Dispute resolved. Escrow settled.');
            await load();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not resolve the dispute.');
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div className="min-h-screen bg-bg text-fg px-4 md:px-6 lg:px-8 py-6 max-w-[1440px] mx-auto space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-border pb-6">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <ShieldCheck className="text-success" size={20} aria-hidden="true" />
                        <span className="font-mono text-xs text-success uppercase font-bold tracking-wider">Admin console</span>
                    </div>
                    <h1 className="text-3xl font-black tracking-tight text-fg">Platform overview</h1>
                </div>
                <div role="tablist" aria-label="Admin sections" className="flex gap-1 bg-surface-2 p-1.5 rounded-2xl overflow-x-auto max-w-full [scrollbar-width:none]">
                    {TABS.map(({ id, label, icon: Icon }) => (
                        <button key={id} type="button" role="tab" aria-selected={activeTab === id} onClick={() => setTab(id)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-all ${activeTab === id ? 'bg-success text-white shadow-sm' : 'text-muted hover:text-fg'}`}>
                            <Icon size={13} aria-hidden="true" />{label}
                            {id === 'disputes' && disputesList.length > 0 && <span className={`ml-0.5 px-1.5 rounded-full text-[10px] ${activeTab === id ? 'bg-white/25' : 'bg-rose-500/15 text-rose-500'}`}>{disputesList.length}</span>}
                        </button>
                    ))}
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="ACCOUNTS" value={stats.totalUsers} icon={Users} subtext="Manage accounts" onClick={() => setTab('users')} />
                <StatCard label="BOOKINGS" value={stats.totalBookings} icon={Banknote} subtext="Money and bookings" onClick={() => setTab('business')} />
                <StatCard label="EVENTS LISTED" value={stats.totalEvents} icon={Calendar} subtext="Moderate listings" onClick={() => setTab('content')} />
                <StatCard label="OPEN DISPUTES" value={stats.totalUsers === '…' ? '…' : disputesList.length} icon={AlertCircle} subtext="Resolve" onClick={() => setTab('disputes')} />
            </div>

            {activeTab === 'business' && <BusinessOverview />}
            {activeTab === 'users' && <UserManagement />}
            {activeTab === 'content' && <ContentModeration />}
            {activeTab === 'announcements' && <Announcements />}
            {activeTab === 'disputes' && <DisputeResolutionCenter disputes={disputesList} onResolve={resolveDispute} busyId={busyId} />}
            {activeTab === 'audit' && (
                <section className="bg-surface border border-border rounded-3xl p-4 sm:p-6 space-y-3" aria-label="Audit log">
                    <h3 className="text-lg font-black text-fg">Audit log</h3>
                    {auditLogs === null ? (
                        <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-12 rounded-xl bg-surface-2 animate-pulse" />)}</div>
                    ) : auditLogs.length === 0 ? (
                        <p className="p-8 text-center text-muted text-sm">Nothing recorded yet.</p>
                    ) : (
                        <ul className="space-y-2">
                            {auditLogs.map((log) => (
                                <li key={log._id || log.id} className="p-3 rounded-xl bg-surface-2 border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                                    <div className="min-w-0">
                                        <span className="font-bold text-fg">{(log.action || 'ACTION').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</span>
                                        <p className="text-[11px] text-muted truncate">
                                            By {log.actor?.name || log.actor?.email || 'System'} · {log.target ? `on ${log.target.name}${log.target.email ? ` (${log.target.email})` : ''}` : log.targetType}{log.metadata?.newRole ? ` · now ${log.metadata.newRole}` : ''}{log.metadata?.title ? ` · "${log.metadata.title}"` : ''}{log.metadata?.reason ? ` · ${log.metadata.reason}` : ''}
                                        </p>
                                    </div>
                                    <span className="text-[10px] font-mono text-muted shrink-0">{new Date(log.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            )}
        </div>
    );
}
