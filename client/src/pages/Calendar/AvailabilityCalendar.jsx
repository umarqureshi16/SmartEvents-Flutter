import React, { useState, useEffect } from 'react';
import axios from '../../api/axios';
import { toast } from 'react-hot-toast';
import { Calendar as CalendarIcon, ArrowLeft, ArrowRight, ShieldAlert, Check } from 'lucide-react';

export default function AvailabilityCalendar() {
    const [blockedDates, setBlockedDates] = useState([]);
    const [loading, setLoading] = useState(true);
    const [currentDate, setCurrentDate] = useState(new Date());
    const [busy, setBusy] = useState(null); // the day being changed
    const [booked, setBooked] = useState({}); // dateString -> what is booked that day

    const fetchBlockedDates = async () => {
        try {
            const res = await axios.get('/vendor/calendar');
            if (res.data.success) {
                setBlockedDates(res.data.data.map(d => new Date(d).toDateString()));
            }
        } catch (err) {
            console.error(err);
            toast.error('Failed to load blocked dates');
        } finally {
            setLoading(false);
        }
    };

    // Days already taken by a confirmed (or delivered) booking.
    const fetchBooked = async () => {
        try {
            const res = await axios.get('/bookings/organizer');
            const map = {};
            for (const bk of res.data.data || []) {
                if (!['confirmed', 'completed'].includes(bk.status) || !bk.eventDetails?.date) continue;
                const start = new Date(bk.eventDetails.date);
                const end = new Date(bk.eventDetails.endDate || bk.eventDetails.date);
                const first = new Date(start.getFullYear(), start.getMonth(), start.getDate());
                const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
                // Every day the booking covers, at most a year.
                const days = Math.min(366, Math.round((last - first) / 86400000) + 1);
                const label = bk.eventId?.title || bk.serviceId?.title || bk.eventDetails.eventType || 'Booking';
                for (let i = 0; i < days; i += 1) {
                    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
                    (map[day.toDateString()] ||= []).push(label);
                }
            }
            setBooked(map);
        } catch { /* the calendar still works without it */ }
    };

    useEffect(() => {
        fetchBlockedDates();
        fetchBooked();
    }, []);

    const toggleDate = async (date) => {
        const dateStr = date.toDateString();
        const isBlocked = blockedDates.includes(dateStr);
        setBusy(dateStr);

        try {
            let res;
            if (isBlocked) {
                res = await axios.post('/vendor/calendar/unblock', { date });
            } else {
                res = await axios.post('/vendor/calendar/block', { date });
            }

            if (res.data.success) {
                setBlockedDates(res.data.data.map(d => new Date(d).toDateString()));
                toast.success(isBlocked ? 'Date is now available' : 'Date is now blocked');
            }
        } catch (err) {
            console.error(err);
            toast.error(err.response?.data?.message || 'Failed to update date status');
        } finally {
            setBusy(null);
        }
    };

    const today = new Date(new Date().toDateString());

    // Calendar Calculations
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();

    const monthNames = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
    ];

    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    const prevMonthTotalDays = new Date(year, month, 0).getDate();

    const days = [];
    // Previous month filler days
    for (let i = firstDayIndex - 1; i >= 0; i--) {
        days.push({
            date: new Date(year, month - 1, prevMonthTotalDays - i),
            isCurrentMonth: false
        });
    }

    // Current month days
    for (let i = 1; i <= totalDays; i++) {
        days.push({
            date: new Date(year, month, i),
            isCurrentMonth: true
        });
    }

    // Next month filler days to complete grid (multiples of 7)
    const remainingDays = 42 - days.length;
    for (let i = 1; i <= remainingDays; i++) {
        days.push({
            date: new Date(year, month + 1, i),
            isCurrentMonth: false
        });
    }

    const nextMonth = () => {
        setCurrentDate(new Date(year, month + 1, 1));
    };

    const prevMonth = () => {
        setCurrentDate(new Date(year, month - 1, 1));
    };

    if (loading) {
        return <div className="min-h-screen flex items-center justify-center text-muted text-xs font-bold uppercase tracking-widest">Loading your availability...</div>;
    }

    return (
        <div className="min-h-screen bg-bg text-fg space-y-6 px-4 md:px-6 py-6 max-w-[1440px] mx-auto">
            {/* Header */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-border">
                <div className="space-y-1">
                    <span className="adyen-badge">VENDOR CALENDAR</span>
                    <h1 className="text-3xl md:text-4xl font-black tracking-tight text-fg">
                        Availability Schedule
                    </h1>
                    <p className="text-xs text-muted font-medium">Block or unblock dates in your schedule. Locked dates block customers from booking your services.</p>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Calendar Grid */}
                <div className="lg:col-span-8 space-y-6">
                    <div className="adyen-card bg-surface border border-border p-6 space-y-6 shadow-sm">
                        {/* Month Selector */}
                        <div className="flex justify-between items-center pb-3 border-b border-border">
                            <h3 className="text-lg font-bold text-fg">
                                {monthNames[month]} {year}
                            </h3>
                            <div className="flex items-center gap-2">
                                <button onClick={prevMonth} className="p-2 border border-border rounded-xl hover:bg-surface-2 transition-colors"
                                aria-label="Previous month">
                                    <ArrowLeft size={16} />
                                </button>
                                <button onClick={nextMonth} className="p-2 border border-border rounded-xl hover:bg-surface-2 transition-colors"
                                aria-label="Next month">
                                    <ArrowRight size={16} />
                                </button>
                            </div>
                        </div>

                        {/* Calendar Grid */}
                        <div className="space-y-2">
                            {/* Weekday headers */}
                            <div className="grid grid-cols-7 text-center text-xs font-mono font-bold text-muted py-2">
                                <span>SUN</span>
                                <span>MON</span>
                                <span>TUE</span>
                                <span>WED</span>
                                <span>THU</span>
                                <span>FRI</span>
                                <span>SAT</span>
                            </div>

                            {/* Days */}
                            <div className="grid grid-cols-7 gap-2">
                                {days.map((day, idx) => {
                                    const key = day.date.toDateString();
                                    const isBlocked = blockedDates.includes(key);
                                    const isToday = today.toDateString() === key;
                                    const isPast = day.date < today;
                                    const jobs = booked[key];
                                    const locked = isPast || !!jobs;
                                    return (
                                        <button
                                            type="button"
                                            key={idx}
                                            disabled={locked || busy === key}
                                            onClick={() => toggleDate(day.date)}
                                            title={jobs ? `Booked: ${jobs.join(', ')}` : isPast ? 'This day has passed' : isBlocked ? 'Click to make this day available' : 'Click to block this day'}
                                            className={`h-24 p-2 rounded-2xl border text-left transition-all flex flex-col justify-between disabled:cursor-default ${
                                                jobs
                                                    ? 'bg-brand/10 border-brand/30 text-fg'
                                                    : isPast
                                                        ? 'bg-surface-2 border-border text-muted opacity-60'
                                                        : isBlocked
                                                            ? 'bg-danger/10 border-danger/30 text-danger hover:bg-danger/20'
                                                            : day.isCurrentMonth
                                                                ? 'bg-surface border-border hover:border-success'
                                                                : 'bg-surface-2 border-border text-muted hover:border-slate-300'
                                            } ${isToday ? 'ring-2 ring-[#0ABF53] ring-offset-2' : ''} ${busy === key ? 'animate-pulse' : ''}`}
                                        >
                                            <span className="text-xs font-bold font-mono">
                                                {day.date.getDate()}
                                            </span>
                                            {jobs ? (
                                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-brand/15 text-brand w-full truncate">
                                                    {jobs.length > 1 ? `${jobs.length} bookings` : jobs[0]}
                                                </span>
                                            ) : isPast ? (
                                                <span className="text-[9px] font-mono font-bold uppercase">Past</span>
                                            ) : isBlocked ? (
                                                <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-200/50 text-rose-700 w-fit uppercase">
                                                    Blocked
                                                </span>
                                            ) : (
                                                <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-success/15 text-success w-fit uppercase">
                                                    Free
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Calendar Legend & Policy */}
                <div className="lg:col-span-4 space-y-4">
                    <div className="adyen-card p-6 bg-surface border border-border space-y-4">
                        <h3 className="text-sm font-bold text-fg uppercase tracking-wider">Calendar Settings</h3>
                        
                        <div className="space-y-3 text-xs font-medium text-muted leading-relaxed">
                            <div className="flex gap-2.5">
                                <div className="w-5 h-5 rounded bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0">
                                    <ShieldAlert size={12} className="text-rose-600" />
                                </div>
                                <p><strong>Blocked days:</strong> organizers cannot send you new offers for these dates. Click a free day to block it, click again to free it.</p>
                            </div>
                            <div className="flex gap-2.5">
                                <div className="w-5 h-5 rounded bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0">
                                    <Check size={12} className="text-emerald-600" />
                                </div>
                                <p><strong>Free days:</strong> organizers can book you or send offers.</p>
                            </div>
                            <div className="flex gap-2.5">
                                <div className="w-5 h-5 rounded bg-brand/15 border border-brand/30 shrink-0" />
                                <p><strong>Booked days:</strong> a confirmed booking already takes the day. Hover a day to see which.</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
