const Notification = require('../models/Notification');
const { emitToUser } = require('./socketManager');
const pushService = require('./pushService');
const { linksFor } = require('./notificationLinks');
const User = require('../models/User');

/** The booking a link opens, if it opens one (the app's push handler opens bookings directly). */
const bookingOf = (link) => (/^\/negotiate\/([a-f0-9]{24})/.exec(link || '') || [])[1];

class NotificationService {
    /**
     * Saves and sends a notification. [link] is the website path it opens; when
     * left out it is worked out from relatedId (a booking opens its offer page,
     * a live request the Live requests page, and so on).
     */
    async createNotification({ recipient, title, message, type, relatedId, priority = 'medium', link }) {
        try {
            if (link === undefined) {
                link = '';
                if (relatedId) {
                    const who = await User.findById(recipient).select('role').lean();
                    link = (await linksFor([relatedId], who?.role))[String(relatedId)] || '';
                }
            }
            const notification = new Notification({
                recipient,
                title,
                message,
                type,
                relatedId,
                priority,
                link
            });
            await notification.save();

            emitToUser(recipient, 'notification', {
                id: notification._id,
                _id: notification._id,
                title,
                message,
                type,
                relatedId,
                link,
                priority,
                isRead: false,
                createdAt: notification.createdAt
            });

            // Phones with the app get a push too (when Firebase is configured).
            const bookingId = bookingOf(link);
            pushService.sendToUser(recipient, {
                title,
                body: message,
                data: { type, relatedId, link, notificationId: notification._id, ...(bookingId ? { bookingId } : {}) },
            }).catch((err) => console.warn('[push] not sent:', err.message));

            return notification;
        } catch (error) {
            console.error('[NotificationService Error]:', error);
            throw error;
        }
    }

    /**
     * The user's notifications, newest first, each with the link it opens.
     * Older ones made before links existed get theirs here, once, and it is saved.
     */
    async getNotifications(userId, role) {
        const list = await Notification.find({ recipient: userId }).sort({ createdAt: -1 }).lean();
        const missing = list.filter((n) => n.link === undefined || n.link === null);
        if (missing.length) {
            const links = await linksFor(missing.map((n) => n.relatedId), role);
            for (const n of missing) n.link = (n.relatedId && links[String(n.relatedId)]) || (/ticket/i.test(n.title) ? '/tickets' : '');
            await Notification.bulkWrite(missing.map((n) => ({ updateOne: { filter: { _id: n._id }, update: { $set: { link: n.link } } } })), { ordered: false }).catch(() => {});
        }
        return list;
    }

    async markAsRead(notificationId, userId) {
        return await Notification.findOneAndUpdate(
            { _id: notificationId, recipient: userId },
            { isRead: true },
            { new: true }
        );
    }

    async markAllAsRead(userId) {
        return await Notification.updateMany({ recipient: userId, isRead: false }, { isRead: true });
    }
}

module.exports = new NotificationService();
