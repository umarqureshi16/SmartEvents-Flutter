import React from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { toast } from 'react-hot-toast';
import { UserRoundPlus } from 'lucide-react';

/** Google's own button has a fixed width: fit it inside the sign-in card on phones. */
export const googleButtonWidth = () =>
    String(Math.max(200, Math.min(360, (typeof window === 'undefined' ? 400 : window.innerWidth) - 96)));

/**
 * "Use a different Google account". The Google button signs in with the
 * account the browser offers; this opens Google's account chooser every time,
 * so people with more than one Google account (one for organizing, one for
 * their vendor business) can pick which one. The server checks the token with
 * Google before signing anyone in.
 */
export default function GoogleAccountChooser({ onToken, disabled }) {
    const choose = useGoogleLogin({
        flow: 'implicit',
        prompt: 'select_account',
        scope: 'openid email profile',
        onSuccess: (t) => onToken(t.access_token),
        onError: () => toast.error('Google sign-in was cancelled.'),
        onNonOAuthError: (e) => {
            if (e?.type === 'popup_closed') return;
            toast.error('The Google window could not open. Allow pop-ups for this site, then try again.');
        },
    });

    return (
        <button type="button" onClick={() => choose()} disabled={disabled}
            className="w-full max-w-[360px] mx-auto flex items-center justify-center gap-2 rounded-full border border-border bg-surface-2 px-4 py-2.5 text-sm font-semibold text-fg hover:border-brand/50 disabled:opacity-50">
            <UserRoundPlus size={16} aria-hidden="true" />
            Use a different Google account
        </button>
    );
}
