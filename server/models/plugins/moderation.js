/**
 * Content moderation for listings the public sees (events, service packages,
 * vendor designs, reviews). An admin can hide an item with a reason; hidden
 * items drop out of every list query and aggregation automatically, so no
 * public list can forget the check.
 *
 * Owners' own lists and the admin console opt in to see them:
 *   Model.find(filter).setOptions({ withHidden: true })
 *   Model.aggregate(pipeline).option({ withHidden: true })
 * Single-document lookups (findById, findOne) are not filtered: bookings and
 * owners must still be able to open an item that was hidden later.
 */
module.exports = function moderation(schema) {
    schema.add({
        hidden: { type: Boolean, default: false, index: true },
        moderation: {
            reason: { type: String, maxlength: 300 },
            by: { type: require('mongoose').Schema.Types.ObjectId, ref: 'User' },
            at: Date,
        },
    });

    function excludeHidden() {
        if (this.getOptions().withHidden) return;
        // A query that asks about `hidden` itself (e.g. the admin console) decides on its own.
        if (Object.prototype.hasOwnProperty.call(this.getFilter(), 'hidden')) return;
        this.where({ hidden: { $ne: true } });
    }
    schema.pre(['find', 'countDocuments'], excludeHidden);

    schema.pre('aggregate', function excludeHiddenFromAggregates() {
        if (this.options?.withHidden) return;
        this.pipeline().unshift({ $match: { hidden: { $ne: true } } });
    });
};
