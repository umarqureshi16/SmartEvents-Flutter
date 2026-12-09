// Tells the site's other open tabs that this one signed in or out, so none of
// them keeps showing an account that has ended. BroadcastChannel where the
// browser has it, otherwise a localStorage "storage" event.
const NAME = 'smartevents-auth';
const KEY = 'smartevents-auth-event';

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(NAME) : null;

export const authChannel = {
    /** 'login' or 'logout'. Other tabs receive it; this tab does not. */
    post(message) {
        try {
            if (channel) channel.postMessage(message);
            else {
                localStorage.setItem(KEY, JSON.stringify({ message, at: Date.now() }));
                localStorage.removeItem(KEY);
            }
        } catch {
            // Private mode or storage disabled: other tabs re-check when shown.
        }
    },

    /** Calls `fn(message)` for messages from other tabs. Returns a stop function. */
    listen(fn) {
        if (channel) {
            const onMessage = (e) => fn(e.data);
            channel.addEventListener('message', onMessage);
            return () => channel.removeEventListener('message', onMessage);
        }
        const onStorage = (e) => {
            if (e.key !== KEY || !e.newValue) return;
            try { fn(JSON.parse(e.newValue).message); } catch { /* ignore */ }
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    },
};
