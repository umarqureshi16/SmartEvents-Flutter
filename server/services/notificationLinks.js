/**
 * Where a notification leads: the website path of the thing it is about, so
 * people can open it instead of only reading it. The app maps the same paths
 * to its own screens.
 *
 * New notifications get their link when they are made. Older ones (made before
 * links existed) get it the first time they are listed, from the record their
 * relatedId points at, and it is saved so the lookup happens once.
 */
const mongoose = require('mongoose');

const model = (name) => mongoose.models[name] || require(`../models/${name}`);

/** The page for a record, as seen by someone with [role]. Null when there is no page to open. */
function pathFor(kind, doc, role) {
    const id = String(doc._id);
    switch (kind) {
        case 'Booking': return `/negotiate/${id}`;
        case 'LiveRequest': return '/live-requests';
        case 'Ticket': return '/tickets';
        case 'Event': return role === 'provider' ? '/my-events' : `/events/${id}`;
        case 'Service': return '/services';
        case 'VendorDesign': return '/design-studio';
        case 'Review': return role === 'provider' ? '/reviews' : (doc.event ? `/events/${doc.event}` : null);
        default: return null;
    }
}

// Checked in this order: a relatedId belongs to exactly one of these.
const KINDS = ['Booking', 'LiveRequest', 'Ticket', 'Event', 'Service', 'VendorDesign', 'Review'];

/**
 * Links for many relatedIds at once: { [relatedId]: path|null }.
 * Hidden (moderated) records are still found, so their owners can open them.
 */
async function linksFor(relatedIds, role) {
    const left = new Set(relatedIds.filter((id) => id && mongoose.Types.ObjectId.isValid(String(id))).map(String));
    const out = {};
    for (const kind of KINDS) {
        if (!left.size) break;
        const docs = await model(kind).find({ _id: { $in: [...left] } }).select('_id event').setOptions({ withHidden: true }).lean();
        for (const d of docs) {
            out[String(d._id)] = pathFor(kind, d, role);
            left.delete(String(d._id));
        }
    }
    for (const id of left) out[id] = null;
    return out;
}

module.exports = { linksFor, pathFor };
