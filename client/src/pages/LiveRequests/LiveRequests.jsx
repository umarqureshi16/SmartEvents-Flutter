import React, { useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { MapPin, Radar, Send, X, Check, Crosshair, Clock, Users, Star, Undo2 } from 'lucide-react';
import axios from '../../api/axios';
import { useWebSockets } from '../../context/WebSocketContext';
import { Button, Card, Input, Textarea, Badge, EmptyState, SkeletonList, formatDate, useConfirm } from '../../components/ui';
import { formatMoney, fromBase, toBase, useMoney } from '../../utils/money';

/**
 * Live requests, like a ride request in inDrive: an organizer says what they
 * need, where and for how much; nearby vendors of that kind answer at once
 * with the same price or their own, and the organizer picks one.
 */
const CATEGORIES = [
    ['venue', 'Venue'], ['catering', 'Catering'], ['decoration', 'Decoration'],
    ['photography', 'Photography'], ['music', 'Music'], ['makeup', 'Makeup'],
];
const STATUS_TONE = { open: 'brand', booked: 'success', cancelled: 'neutral', expired: 'warning' };
const errorOf = (err, fallback) => err.response?.data?.errors?.[0]?.message || err.response?.data?.message || fallback;
const timeLeft = (until) => {
    const h = Math.max(0, Math.round((new Date(until) - Date.now()) / 3600000));
    return h >= 1 ? `${h} h left` : 'closing soon';
};

/** Lets the user pick a city from the list or use the device's position. */
function PlacePicker({ places, value, onChange }) {
    const [locating, setLocating] = useState(false);
    const useDevice = () => {
        if (!navigator.geolocation) return toast.error('This browser cannot share your location. Choose a city instead.');
        setLocating(true);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setLocating(false);
                onChange({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: value?.label && !value.fromList ? value.label : 'My area' });
            },
            () => { setLocating(false); toast.error('Location was not shared. Choose a city instead.'); },
            { enableHighAccuracy: false, timeout: 10000 },
        );
    };
    return (
        <div className="space-y-2">
            <label htmlFor="live-place" className="block text-xs font-bold text-fg">Where</label>
            <div className="flex gap-2">
                <select
                    id="live-place"
                    className="flex-1 min-w-0 bg-surface-2 border border-border rounded-xl px-4 py-3 text-sm text-fg outline-none focus:border-brand"
                    value={value?.fromList ? value.label : ''}
                    onChange={(e) => {
                        const p = places.find((x) => x.name === e.target.value);
                        if (p) onChange({ lat: p.lat, lng: p.lng, label: p.name, fromList: true });
                    }}
                >
                    <option value="">{value && !value.fromList ? 'Using your location' : 'Choose a city'}</option>
                    {places.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                </select>
                <Button type="button" variant="secondary" icon={Crosshair} loading={locating} onClick={useDevice}>
                    <span className="hidden sm:inline">Use my location</span>
                </Button>
            </div>
            {value && !value.fromList && (
                <Input
                    label="Area name (shown to vendors)"
                    id="live-area"
                    value={value.label}
                    maxLength={120}
                    onChange={(e) => onChange({ ...value, label: e.target.value })}
                    hint="Vendors see this name and how far away it is, never your exact position."
                />
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ organizer */

function OrganizerView({ places }) {
    const { socket } = useWebSockets();
    const navigate = useNavigate();
    const confirm = useConfirm();
    const money = useMoney();
    const [list, setList] = useState(null);
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState({});
    const [form, setForm] = useState({ category: 'catering', eventType: '', date: '', guests: '', budget: '', radiusKm: 15, notes: '', location: null });
    const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target ? e.target.value : e }));

    const load = useCallback(() => axios.get('/live-requests/mine').then((r) => setList(r.data.data)).catch(() => setList([])), []);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        if (!socket) return undefined;
        socket.on('live-offer', load);
        return () => socket.off('live-offer', load);
    }, [socket, load]);

    const check = () => {
        const e = {};
        if (form.eventType.trim().length < 2) e.eventType = 'Event type must be at least 2 characters';
        if (!form.date) e.date = 'Choose the event date';
        else if (new Date(form.date) < new Date(new Date().toDateString())) e.date = 'The event date cannot be in the past.';
        if (form.guests !== '' && (!Number.isInteger(Number(form.guests)) || Number(form.guests) < 1)) e.guests = 'Guests must be at least 1';
        if (!(Number(form.budget) > 0)) e.budget = 'Your price must be more than 0';
        if (!form.location) e.location = 'Choose a city or use your location';
        else if (form.location.label.trim().length < 2) e.location = 'Name the area, e.g. DHA Lahore';
        setErrors(e);
        return Object.keys(e).length === 0;
    };

    const submit = async (ev) => {
        ev.preventDefault();
        if (!check()) return;
        setBusy(true);
        try {
            const { lat, lng, label } = form.location;
            const res = await axios.post('/live-requests', {
                category: form.category, eventType: form.eventType.trim(), date: form.date,
                guests: form.guests === '' ? undefined : Number(form.guests),
                notes: form.notes.trim() || undefined,
                budget: toBase(form.budget), radiusKm: Number(form.radiusKm),
                location: { lat, lng, label: label.trim() },
            });
            const n = res.data.data.vendorsNotified;
            toast.success(n ? `Sent to ${n} vendor${n === 1 ? '' : 's'} nearby. Offers will appear here.` : 'Posted. No vendors are in range yet; try a wider distance.');
            setForm((f) => ({ ...f, eventType: '', notes: '', budget: '', guests: '' }));
            load();
        } catch (err) {
            toast.error(errorOf(err, 'Could not post your request.'));
        } finally {
            setBusy(false);
        }
    };

    const accept = async (r, o) => {
        if (!(await confirm({ title: 'Book this vendor?', message: `${o.vendor} for ${formatMoney(o.price)}. The booking is confirmed at once and the payment is held in escrow.`, confirmLabel: 'Book' }))) return;
        try {
            const res = await axios.post(`/live-requests/${r.id}/accept/${o.id}`);
            toast.success('Booked. The vendor has been told.');
            navigate(`/negotiate/${res.data.data.bookingId}`);
        } catch (err) {
            toast.error(errorOf(err, 'Could not accept this offer.'));
            load();
        }
    };

    const cancel = async (r) => {
        if (!(await confirm({ title: 'Close this request?', message: 'Vendors will no longer see it or be able to offer.', confirmLabel: 'Close request', tone: 'danger' }))) return;
        try {
            await axios.post(`/live-requests/${r.id}/cancel`);
            load();
        } catch (err) {
            toast.error(errorOf(err, 'Could not close the request.'));
        }
    };

    return (
        <div className="grid lg:grid-cols-[minmax(0,420px)_1fr] gap-6 items-start">
            <Card className="p-5 sm:p-6">
                <form onSubmit={submit} className="space-y-4" noValidate>
                    <h2 className="text-lg font-black text-fg">Ask vendors near you</h2>
                    <div className="space-y-1.5">
                        <label htmlFor="live-cat" className="block text-xs font-bold text-fg">What do you need?</label>
                        <select id="live-cat" value={form.category} onChange={set('category')}
                            className="w-full bg-surface-2 border border-border rounded-xl px-4 py-3 text-sm text-fg outline-none focus:border-brand">
                            {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </div>
                    <Input label="Event" id="live-event" placeholder="e.g. Walima, Birthday, Office dinner" maxLength={60} value={form.eventType} onChange={set('eventType')} error={errors.eventType} />
                    <div className="grid grid-cols-2 gap-3">
                        <Input label="Date" id="live-date" type="date" value={form.date} onChange={set('date')} error={errors.date} min={new Date().toISOString().slice(0, 10)} />
                        <Input label="Guests" id="live-guests" type="number" min="1" value={form.guests} onChange={set('guests')} error={errors.guests} />
                    </div>
                    <Input label={`Your price (${money.currency})`} id="live-budget" type="number" min="1" value={form.budget} onChange={set('budget')} error={errors.budget}
                        hint="Vendors can accept it or offer their own price." />
                    <PlacePicker places={places} value={form.location} onChange={(loc) => setForm((f) => ({ ...f, location: loc }))} />
                    {errors.location && <p className="text-xs text-danger font-medium">{errors.location}</p>}
                    <div className="space-y-1.5">
                        <label htmlFor="live-radius" className="flex justify-between text-xs font-bold text-fg">
                            <span>How far may vendors come from?</span><span className="text-brand">{form.radiusKm} km</span>
                        </label>
                        <input id="live-radius" type="range" min="1" max="100" value={form.radiusKm} onChange={set('radiusKm')} className="w-full accent-brand" />
                    </div>
                    <Textarea label="Notes (optional)" id="live-notes" maxLength={500} value={form.notes} onChange={set('notes')} placeholder="Menu, style, timings..." />
                    <Button type="submit" className="w-full" icon={Radar} loading={busy}>Send to nearby vendors</Button>
                </form>
            </Card>

            <div className="space-y-4 min-w-0">
                <h2 className="text-lg font-black text-fg">Your requests</h2>
                {list === null ? <SkeletonList count={2} cols="" /> : list.length === 0 ? (
                    <EmptyState icon={Radar} title="No requests yet" description="Post one and vendors nearby answer with their offers in minutes." />
                ) : list.map((r) => (
                    <Card key={r.id} className="p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="font-black text-fg truncate">{r.eventType} · <span className="capitalize">{r.category}</span></p>
                                <p className="text-xs text-muted flex flex-wrap gap-x-3 gap-y-1 mt-1">
                                    <span className="inline-flex items-center gap-1"><MapPin size={12} />{r.placeLabel}, {r.radiusKm} km</span>
                                    <span>{formatDate(r.date)}</span>
                                    <span>Your price {formatMoney(r.budget)}</span>
                                    {r.status === 'open' && <span className="inline-flex items-center gap-1"><Clock size={12} />{timeLeft(r.expiresAt)}</span>}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                                {r.status === 'open' && <Button size="sm" variant="ghost" icon={X} onClick={() => cancel(r)}>Close</Button>}
                                {r.booking && <Button size="sm" variant="secondary" onClick={() => navigate(`/negotiate/${r.booking}`)}>View booking</Button>}
                            </div>
                        </div>
                        {r.offers.length === 0 ? (
                            r.status === 'open' && <p className="text-sm text-muted flex items-center gap-2"><Radar size={16} className="animate-pulse text-brand" />Waiting for offers from vendors nearby...</p>
                        ) : (
                            <ul className="divide-y divide-border">
                                {r.offers.map((o) => (
                                    <li key={o.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="font-bold text-fg truncate">{o.vendor}</p>
                                            <p className="text-xs text-muted flex flex-wrap gap-x-3">
                                                <span>{o.distanceKm} km away</span>
                                                {o.reviews > 0 && <span className="inline-flex items-center gap-1"><Star size={11} className="text-warning" />{Number(o.rating).toFixed(1)} ({o.reviews})</span>}
                                                {o.message && <span className="italic break-words">"{o.message}"</span>}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <span className={`font-black ${o.price <= r.budget ? 'text-success' : 'text-fg'}`}>{formatMoney(o.price)}</span>
                                            {r.status === 'open' && o.status === 'pending' && <Button size="sm" icon={Check} onClick={() => accept(r, o)}>Accept</Button>}
                                            {o.status !== 'pending' && <Badge tone={o.status === 'accepted' ? 'success' : 'neutral'}>{o.status}</Badge>}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                ))}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ vendor */

function VendorBase({ places, current, onSaved }) {
    const [loc, setLoc] = useState(null);
    const [radius, setRadius] = useState(current?.serviceRadiusKm || 25);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        if (!loc) return toast.error('Choose a city or use your location');
        if (loc.label.trim().length < 2) return toast.error('Name the area, e.g. DHA Lahore');
        setBusy(true);
        try {
            await axios.put('/live-requests/location', { lat: loc.lat, lng: loc.lng, label: loc.label.trim(), serviceRadiusKm: Number(radius) });
            toast.success('Saved. You will now see requests around there.');
            onSaved();
        } catch (err) {
            toast.error(errorOf(err, 'Could not save your location.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card className="p-5 sm:p-6 space-y-4">
            <div>
                <h2 className="text-lg font-black text-fg">Where you work from</h2>
                <p className="text-sm text-muted">
                    {current?.label ? `Now: ${current.label}, up to ${current.serviceRadiusKm} km.` : 'Set this to see requests from organizers near you.'}
                    {' '}Organizers see only how far you are, never your address.
                </p>
            </div>
            <PlacePicker places={places} value={loc} onChange={setLoc} />
            <div className="space-y-1.5">
                <label htmlFor="live-reach" className="flex justify-between text-xs font-bold text-fg">
                    <span>How far you travel</span><span className="text-brand">{radius} km</span>
                </label>
                <input id="live-reach" type="range" min="1" max="100" value={radius} onChange={(e) => setRadius(e.target.value)} className="w-full accent-brand" />
            </div>
            <Button className="w-full" icon={MapPin} loading={busy} onClick={save}>Save</Button>
        </Card>
    );
}

function OfferBox({ r, onDone }) {
    const money = useMoney();
    const [price, setPrice] = useState(String(fromBase(r.myOffer?.price ?? r.budget)));
    const [message, setMessage] = useState(r.myOffer?.message || '');
    const [busy, setBusy] = useState(false);
    const send = async (value) => {
        if (!(Number(value) > 0)) return toast.error('Your price must be more than 0');
        setBusy(true);
        try {
            await axios.put(`/live-requests/${r.id}/offer`, { price: toBase(value), message: message.trim() || undefined });
            toast.success('Offer sent. The organizer sees it now.');
            onDone();
        } catch (err) {
            toast.error(errorOf(err, 'Could not send your offer.'));
            onDone();
        } finally {
            setBusy(false);
        }
    };
    const withdraw = async () => {
        try {
            await axios.delete(`/live-requests/${r.id}/offer`);
            onDone();
        } catch (err) {
            toast.error(errorOf(err, 'Could not withdraw.'));
        }
    };
    return (
        <div className="space-y-3 pt-3 border-t border-border">
            <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="success" icon={Check} loading={busy} onClick={() => send(fromBase(r.budget))}>
                    Accept {formatMoney(r.budget)}
                </Button>
                {r.myOffer?.status === 'pending' && <Button size="sm" variant="ghost" icon={Undo2} onClick={withdraw}>Withdraw my offer</Button>}
            </div>
            <div className="grid sm:grid-cols-[160px_1fr_auto] gap-2 items-end">
                <Input label={`Or your price (${money.currency})`} id={`price-${r.id}`} type="number" min="1" value={price} onChange={(e) => setPrice(e.target.value)} />
                <Input label="Message (optional)" id={`msg-${r.id}`} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What is included" />
                <Button size="md" variant="secondary" icon={Send} loading={busy} onClick={() => send(price)}>{r.myOffer ? 'Update' : 'Offer'}</Button>
            </div>
        </div>
    );
}

function VendorView({ places }) {
    const { socket } = useWebSockets();
    const [data, setData] = useState(null);
    const [editBase, setEditBase] = useState(false);
    const load = useCallback(() => axios.get('/live-requests/nearby').then((r) => setData(r.data.data)).catch((err) => {
        toast.error(errorOf(err, 'Could not load requests.'));
        setData({ needsLocation: true, requests: [] });
    }), []);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        if (!socket) return undefined;
        socket.on('live-request', load);
        socket.on('live-offer-accepted', load);
        return () => { socket.off('live-request', load); socket.off('live-offer-accepted', load); };
    }, [socket, load]);

    if (data === null) return <SkeletonList count={2} cols="" />;
    const showBase = data.needsLocation || editBase;
    return (
        <div className="grid lg:grid-cols-[minmax(0,380px)_1fr] gap-6 items-start">
            <div className="space-y-4">
                {showBase ? (
                    <VendorBase places={places} current={data.location} onSaved={() => { setEditBase(false); load(); }} />
                ) : (
                    <Card className="p-5 space-y-2">
                        <p className="text-sm text-muted">You see requests around</p>
                        <p className="font-black text-fg flex items-center gap-2"><MapPin size={16} className="text-brand" />{data.location.label}, up to {data.location.serviceRadiusKm} km</p>
                        <Button size="sm" variant="secondary" onClick={() => setEditBase(true)}>Change</Button>
                    </Card>
                )}
            </div>
            <div className="space-y-4 min-w-0">
                <h2 className="text-lg font-black text-fg flex items-center gap-2"><Radar size={18} className="text-brand" />Requests near you</h2>
                {data.needsLocation ? (
                    <EmptyState icon={MapPin} title="Set where you work from" description="Then requests from organizers nearby appear here as they are posted." />
                ) : data.requests.length === 0 ? (
                    <EmptyState icon={Radar} title="Nothing nearby right now" description="New requests appear here at once, and you get a notification." />
                ) : data.requests.map((r) => (
                    <Card key={r.id} className="p-5 space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                                <p className="font-black text-fg">{r.eventType} · <span className="capitalize">{r.category}</span></p>
                                <p className="text-xs text-muted flex flex-wrap gap-x-3 gap-y-1 mt-1">
                                    <span className="inline-flex items-center gap-1"><MapPin size={12} />{r.placeLabel} · {r.distanceKm} km away</span>
                                    <span>{formatDate(r.date)}</span>
                                    {r.guests && <span className="inline-flex items-center gap-1"><Users size={12} />{r.guests}</span>}
                                    <span className="inline-flex items-center gap-1"><Clock size={12} />{timeLeft(r.expiresAt)}</span>
                                </p>
                            </div>
                            <div className="text-right">
                                <p className="font-black text-success">{formatMoney(r.budget)}</p>
                                <p className="text-[11px] text-muted">{r.organizer} · {r.offers} offer{r.offers === 1 ? '' : 's'}</p>
                            </div>
                        </div>
                        {r.notes && <p className="text-sm text-muted break-words">{r.notes}</p>}
                        {r.myOffer?.status === 'pending' && <Badge tone="brand">Your offer: {formatMoney(r.myOffer.price)}</Badge>}
                        <OfferBox r={r} onDone={load} />
                    </Card>
                ))}
            </div>
        </div>
    );
}

export default function LiveRequests() {
    const user = useSelector((s) => s.auth.user);
    const [places, setPlaces] = useState([]);
    useEffect(() => { axios.get('/live-requests/places').then((r) => setPlaces(r.data.data || [])).catch(() => {}); }, []);
    const vendor = user?.role === 'provider';
    return (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
            <header>
                <p className="text-xs font-bold uppercase tracking-wider text-brand">Live requests</p>
                <h1 className="text-3xl md:text-4xl font-black tracking-tight text-fg">{vendor ? 'Organizers near you need a vendor' : 'Get offers from vendors nearby'}</h1>
                <p className="text-sm text-muted mt-1 max-w-2xl">
                    {vendor
                        ? 'Answer with their price or your own. If they pick you, it becomes a confirmed booking.'
                        : 'Say what you need and the price you offer. Vendors nearby answer within minutes; pick the offer you like and it is booked.'}
                </p>
            </header>
            {vendor ? <VendorView places={places} /> : <OrganizerView places={places} />}
        </div>
    );
}
