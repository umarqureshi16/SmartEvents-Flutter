import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Ticket as TicketIcon, QrCode, Calendar, MapPin, Download, Search, ShieldCheck, X, Sparkles } from 'lucide-react';
import axios from '../../api/axios';
import { useConfirm } from '../../components/ui';
import { toast } from 'react-hot-toast';

export default function TicketWallet({ user }) {
    const confirm = useConfirm();
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedTicket, setSelectedTicket] = useState(null);
    const [tickets, setTickets] = useState([]);
    const [loading, setLoading] = useState(true);
    const [eligible, setEligible] = useState([]); // confirmed event bookings without a pass yet
    const [issuing, setIssuing] = useState(null);

    const role = user?.role;
    const fetchTickets = useCallback(async () => {
        setLoading(true);
        try {
            const [res, bk] = await Promise.all([
                axios.get('/tickets/my'),
                // Only organizers have event bookings to turn into passes.
                role === 'customer'
                    ? axios.get('/bookings/my').catch(() => ({ data: { data: [] } }))
                    : Promise.resolve({ data: { data: [] } }),
            ]);
            const have = new Set((res.data.data || res.data.tickets || []).filter((t) => ['active', 'checked_in'].includes(t.status)).map((t) => String(t.event?._id || t.event)));
            setEligible((bk.data.data || []).filter((b) => ['confirmed', 'completed'].includes(b.status) && b.eventId?._id && !have.has(String(b.eventId._id)))
                .filter((b, i, arr) => arr.findIndex((x) => x.eventId._id === b.eventId._id) === i));
            if (res.data.success) {
                setTickets(res.data.data || []);
            }
        } catch (err) {
            console.error(err);
            toast.error('Failed to load tickets.');
        } finally {
            setLoading(false);
        }
    }, [role]);

    useEffect(() => {
        fetchTickets();
    }, [fetchTickets]);

    const cancelTicket = async (ticket) => {
        if (!(await confirm({ title: 'Cancel this pass?', message: 'It will no longer be valid for entry.', confirmLabel: 'Cancel pass', cancelLabel: 'Keep it', tone: 'danger' }))) return;
        try {
            await axios.put(`/tickets/${ticket._id}/cancel`);
            toast.success('Ticket cancelled.');
            await fetchTickets();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not cancel the ticket.');
        }
    };

    const STATUS_STYLE = {
        active: ['bg-emerald-100 text-emerald-800', 'Valid'],
        checked_in: ['bg-sky-100 text-sky-800', 'Checked in'],
        cancelled: ['bg-slate-100 text-slate-600', 'Cancelled'],
        refunded: ['bg-slate-100 text-slate-600', 'Refunded'],
    };

    // The wallet previously fell back to two invented demo tickets when the
    // database returned nothing, so an empty wallet looked populated.
    const filteredTickets = tickets.filter(t =>
        t.event?.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        t.ticketNumber?.toLowerCase().includes(searchQuery.toLowerCase())
    );

    if (loading) {
        return <div className="min-h-screen flex items-center justify-center text-muted text-xs font-bold uppercase tracking-widest">Loading your passes...</div>;
    }

    return (
        <div className="min-h-screen bg-bg text-fg space-y-6 px-4 md:px-6 py-6 max-w-[1440px] mx-auto">
            {/* Header */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-border">
                <div className="space-y-1">
                    <span className="adyen-badge">ATTENDEE PASS WALLET</span>
                    <h1 className="text-3xl md:text-4xl font-black tracking-tight text-fg">
                        Digital Ticket Passes & QR Wallet
                    </h1>
                    <p className="text-xs text-muted font-medium">Scan your encrypted QR passes for staff gate entry.</p>
                </div>

                <div className="relative w-full sm:w-72">
                    <Search className="absolute left-3.5 top-3 text-muted" size={16} />
                    <input
                        type="text"
                        placeholder="Search passes..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full bg-surface border border-border rounded-full pl-10 pr-4 py-2.5 text-xs text-fg outline-none focus:border-success"
                    />
                </div>
            </div>

            {/* Confirmed events that can have a pass */}
            {eligible.length > 0 && (
                <section className="adyen-card p-5 bg-surface border border-border rounded-3xl space-y-3" aria-labelledby="get-pass-h">
                    <h2 id="get-pass-h" className="text-sm font-black text-fg uppercase tracking-wider">Get your entry pass</h2>
                    <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {eligible.map((b) => (
                            <li key={b._id} className="flex items-center gap-3 p-3 rounded-2xl bg-surface-2 border border-border">
                                {b.eventId.image ? <img src={b.eventId.image} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" /> : <span className="w-12 h-12 rounded-xl bg-success/10 text-success flex items-center justify-center shrink-0"><QrCode size={20} aria-hidden="true" /></span>}
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-bold text-fg truncate">{b.eventId.title}</span>
                                    <span className="block text-[11px] text-muted">{new Date(b.eventDetails?.date || b.eventId.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                                </span>
                                <button
                                    disabled={issuing === b._id}
                                    onClick={async () => {
                                        setIssuing(b._id);
                                        try {
                                            await axios.post('/tickets/purchase', { eventId: b.eventId._id, ticketType: 'General' });
                                            toast.success('Pass issued. Its QR code is below.');
                                            await fetchTickets();
                                        } catch (err) {
                                            toast.error(err.response?.data?.message || 'Could not issue the pass.');
                                        } finally {
                                            setIssuing(null);
                                        }
                                    }}
                                    className="shrink-0 bg-success hover:opacity-90 text-white text-xs font-bold rounded-xl px-3 py-2 disabled:opacity-50"
                                >
                                    {issuing === b._id ? 'Issuing…' : 'Get pass'}
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {filteredTickets.length === 0 && (
                <div className="adyen-card p-8 text-center bg-surface border border-dashed border-border rounded-3xl space-y-2">
                    <QrCode size={36} className="mx-auto text-muted" aria-hidden="true" />
                    <p className="text-sm font-bold text-fg">{searchQuery ? 'No passes match your search.' : 'No passes yet'}</p>
                    {!searchQuery && <p className="text-xs text-muted">Passes are issued for events you have booked. {eligible.length ? 'Get one above.' : 'Book an event, then come back here for its QR pass.'}</p>}
                </div>
            )}

            {/* Passes Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {filteredTickets.map(ticket => (
                    <div
                        key={ticket._id}
                        className="adyen-card p-6 bg-surface border border-border rounded-3xl flex flex-col justify-between space-y-6 hover:border-success shadow-md cursor-pointer"
                        onClick={() => setSelectedTicket(ticket)}
                    >
                        <div className="space-y-3">
                            <div className="flex items-center justify-between border-b border-border pb-3">
                                <span className="adyen-badge bg-success/10 text-success border-none font-bold">
                                    {ticket.ticketType === 'VIP' ? 'VIP Pass' : 'General Admission'}
                                </span>
                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${(STATUS_STYLE[ticket.status] || STATUS_STYLE.cancelled)[0]}`}>
                                    {(STATUS_STYLE[ticket.status] || STATUS_STYLE.cancelled)[1]}
                                </span>
                            </div>

                            <h3 className="text-xl font-bold text-fg">{ticket.event?.title || 'Public Event'}</h3>

                            <div className="space-y-1 text-xs text-muted font-semibold pt-1">
                                <div className="flex items-center gap-2">
                                    <Calendar size={14} className="text-success" />
                                    <span>{new Date(ticket.event?.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <MapPin size={14} className="text-success" />
                                    <span>{ticket.event?.location || 'Main Arena'}</span>
                                </div>
                            </div>
                        </div>

                        <div className="p-4 rounded-2xl bg-surface-2 border border-border flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <QrCode size={28} className="text-success" />
                                <div>
                                    <span className="text-[10px] font-mono text-muted block uppercase font-bold">TICKET SERIAL</span>
                                    <span className="text-xs font-mono font-bold text-fg">{ticket.ticketNumber}</span>
                                </div>
                            </div>
                            <span className="text-xs text-success font-bold">View QR Pass →</span>
                        </div>

                        {ticket.status === 'active' && (
                            <button
                                onClick={(e) => { e.stopPropagation(); cancelTicket(ticket); }}
                                className="text-[11px] font-bold text-rose-600 hover:underline self-start"
                            >
                                Cancel this pass
                            </button>
                        )}
                    </div>
                ))}
            </div>

            {/* Selected Ticket Drawer / Modal */}
            <AnimatePresence>
                {selectedTicket && (
                    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
                        <motion.div
                            initial={{ scale: 0.9, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.9, opacity: 0 }}
                            className="adyen-card max-w-sm w-full max-h-[90vh] overflow-y-auto bg-surface p-6 border border-border rounded-3xl space-y-6 shadow-2xl relative"
                        >
                            <button
                                onClick={() => setSelectedTicket(null)}
                                className="absolute top-4 right-4 text-muted hover:text-fg"
                            >
                                <X size={20} />
                            </button>

                            <div className="text-center space-y-1">
                                <span className="adyen-badge bg-success/15 text-success border-none font-bold uppercase mx-auto">
                                    {selectedTicket.passTier || 'VIP Premium Pass'}
                                </span>
                                <h3 className="text-lg font-bold text-fg">{selectedTicket.event?.title || 'Public Event'}</h3>
                            </div>

                            <div className="bg-surface-2 p-6 rounded-2xl border border-border flex flex-col items-center justify-center space-y-4">
                                <img
                                    src={selectedTicket.qrCode}
                                    alt={`QR pass for ticket ${selectedTicket.ticketNumber}`}
                                    className="w-44 h-44 bg-surface p-2 rounded-xl shadow-sm border border-border"
                                />
                                <div className="text-center">
                                    <span className="text-[10px] font-mono text-muted block uppercase font-bold">PASS SERIAL NUMBER</span>
                                    <span className="text-xs font-mono font-bold text-fg">{selectedTicket.ticketNumber}</span>
                                </div>
                            </div>

                            <div className="text-xs font-semibold text-muted space-y-2 pt-2 border-t border-border">
                                <div className="flex justify-between">
                                    <span>Date:</span>
                                    <span className="text-fg">{new Date(selectedTicket.event?.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span>Venue:</span>
                                    <span className="text-fg truncate max-w-[200px]">{selectedTicket.event?.location}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span>Holder:</span>
                                    <span className="text-fg">{user?.name}</span>
                                </div>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
