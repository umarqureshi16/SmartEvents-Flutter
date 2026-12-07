// Opening a notification: it is marked read and the page it is about opens.
// The server gives each notification its `link` (a path on this site, or '' when
// there is nothing to open), see server/services/notificationLinks.js.

/** What the open button says for a link, e.g. "Open the booking". */
export function openLabel(link) {
    if (!link) return null;
    if (/^\/negotiate\/[^?]+\?view=design/.test(link)) return 'Open the design';
    if (link.startsWith('/negotiate/')) return 'Open the booking';
    if (link.startsWith('/live-requests')) return 'Open live requests';
    if (link.startsWith('/tickets')) return 'Open my tickets';
    if (link.startsWith('/events/')) return 'Open the event';
    if (link.startsWith('/my-events')) return 'Open my events';
    if (link.startsWith('/services')) return 'Open my packages';
    if (link.startsWith('/design-studio')) return 'Open Design Studio';
    if (link.startsWith('/reviews')) return 'Open my reviews';
    return 'Open';
}

/** Only paths on this site are followed. */
export const safeLink = (link) => (typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '');
