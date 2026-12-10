import { describe, it, expect, vi } from 'vitest';
import { authChannel, sessionHint } from './authChannel';

describe('authChannel', () => {
    it('delivers a sign-out to the other tabs', async () => {
        // A second listener on the same channel name stands in for another tab.
        const other = new BroadcastChannel('smartevents-auth');
        const got = new Promise((resolve) => { other.onmessage = (e) => resolve(e.data); });
        authChannel.post('logout');
        await expect(got).resolves.toBe('logout');
        other.close();
    });

    it('calls listeners for messages from other tabs and stops when asked', async () => {
        const fn = vi.fn();
        const stop = authChannel.listen(fn);
        const other = new BroadcastChannel('smartevents-auth');
        other.postMessage('logout');
        await vi.waitFor(() => expect(fn).toHaveBeenCalledWith('logout'));
        stop();
        other.postMessage('login');
        await new Promise((r) => setTimeout(r, 50));
        expect(fn).toHaveBeenCalledTimes(1);
        other.close();
    });
});

describe('sessionHint', () => {
    it('asks the server until this browser has been seen signed out', () => {
        localStorage.clear();
        expect(sessionHint.maybeSignedIn()).toBe(true);   // first visit: check
        sessionHint.set(false);
        expect(sessionHint.maybeSignedIn()).toBe(false);  // known visitor: skip
        sessionHint.set(true);
        expect(sessionHint.maybeSignedIn()).toBe(true);   // signed in: check
    });
});
