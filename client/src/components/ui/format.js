// Formatting helpers: one place, so currency and dates stay consistent.
import { formatMoney } from '../../utils/money';

// Stored amounts are US dollars; they are shown in the viewer's own currency
// (the country in their profile). See utils/money.js.
export const formatCurrency = (amount) => formatMoney(amount);

export const formatDate = (value, opts = {}) => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...opts }).format(d);
};

export const formatDateTime = (value) => formatDate(value, { hour: '2-digit', minute: '2-digit' });

/** Calendar days an event covers: 1 for a one-day event. */
export const dayCount = (start, end) => {
    if (!start || !end) return 1;
    const a = new Date(start); const b = new Date(end);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 1;
    a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
    return Math.max(1, Math.round((b - a) / 86400000) + 1);
};

/**
 * One date, or a range for events over several days:
 * "23 Jan 2027", "23–25 Jan 2027 · 3 days", "30 Jan – 2 Feb 2027 · 4 days".
 */
export const formatDateRange = (start, end, { withDays = true } = {}) => {
    const days = dayCount(start, end);
    if (days <= 1) return formatDate(start);
    const a = new Date(start); const b = new Date(end);
    const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
    const sameYear = a.getFullYear() === b.getFullYear();
    const first = sameMonth ? String(a.getDate()) : formatDate(a, sameYear ? { year: undefined } : {});
    const range = `${first}${sameMonth ? '–' : ' – '}${formatDate(b)}`;
    return withDays ? `${range} · ${days} days` : range;
};

export const formatRelative = (value) => {
    if (!value) return '—';
    const diff = Date.now() - new Date(value).getTime();
    const mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.round(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return formatDate(value);
};

/** Maps schema status values to user-facing labels and a tone. */
export const BOOKING_STATUS = {
    pending: { label: 'Awaiting response', tone: 'neutral' },
    negotiating: { label: 'In negotiation', tone: 'warning' },
    confirmed: { label: 'Confirmed', tone: 'success' },
    completed: { label: 'Completed', tone: 'success' },
    rejected: { label: 'Declined', tone: 'danger' },
    cancelled: { label: 'Cancelled', tone: 'danger' },
    disputed: { label: 'Disputed', tone: 'warning' },
    no_show: { label: 'No-show', tone: 'danger' },
};
