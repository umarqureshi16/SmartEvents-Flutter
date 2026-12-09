import { describe, it, expect, vi } from 'vitest';
import { authChannel } from './authChannel';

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
