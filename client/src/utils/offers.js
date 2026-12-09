/** The date a booking is for (its own date, or the listed event's). */
export const offerDate = (b) => b?.eventDetails?.date || b?.eventId?.date || null;

/**
 * True when an open offer is for a date that has already gone by (a day of
 * grace covers time zones). The server no longer lets it be agreed or
 * countered; it can only be declined.
 */
export const datePassed = (b) => {
    const d = offerDate(b);
    return !!d && ['pending', 'negotiating'].includes(b.status) && new Date(d).getTime() < Date.now() - 24 * 3600 * 1000;
};

/** True once a booking's event has begun, so delivery can be confirmed. */
export const hasStarted = (b) => {
    const d = offerDate(b);
    return !d || new Date(d).getTime() <= Date.now() + 24 * 3600 * 1000;
};
