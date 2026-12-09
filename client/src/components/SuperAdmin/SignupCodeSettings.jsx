import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { toast } from 'react-hot-toast';
import axios from '../../api/axios';
import { Button, Input, formatDateTime } from '../ui';

const MIN_LENGTH = 8;

// The two codes the Super Admin controls. Both are stored hashed on the
// server and never sent back, so they can only be replaced, not shown.
const CODES = {
    admin: {
        endpoint: '/super-admin/signup-code',
        title: 'Admin access code',
        description: 'Admins enter this code when they sign up and every time they sign in. The code set on the server (ADMIN_SIGNUP_CODE on Render) always works; a code set here works as well.',
        envName: 'ADMIN_SIGNUP_CODE',
        noneLabel: 'Not set: admins sign in without a code',
        saved: 'Admin access code updated. Tell your admins the new code.',
        lettersAndDigits: false,
    },
    superAdmin: {
        endpoint: '/super-admin/login-code',
        title: 'Super Admin access code',
        description: 'The only thing needed to sign in as Super Admin: no email or password. Keep it private.',
        envName: 'SUPERADMIN_LOGIN_CODE',
        noneLabel: 'Not set: the Super Admin signs in with email and password',
        saved: 'Super Admin access code updated. Use it the next time you sign in.',
        lettersAndDigits: true,
    },
};

/** Lets the Super Admin replace one of the access codes. */
const SignupCodeSettings = ({ kind = 'admin' }) => {
    const cfg = CODES[kind];
    const SOURCE_LABEL = { console: 'Set from this console', environment: `Server setting (${cfg.envName})`, none: cfg.noneLabel };
    const [status, setStatus] = useState(null);
    const [code, setCode] = useState('');
    const [confirm, setConfirm] = useState('');
    const [saving, setSaving] = useState(false);

    const load = async () => {
        try {
            const res = await axios.get(cfg.endpoint);
            setStatus(res.data.data);
        } catch {
            setStatus(null);
        }
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, [kind]);

    // Same rules as the server (services/superAdminAccess.js, adminCodeService.js).
    const value = code.trim();
    const problem = !code ? null
        : value.length < MIN_LENGTH ? `Use at least ${MIN_LENGTH} characters.`
        : cfg.lettersAndDigits && !(/[A-Za-z]/.test(value) && /\d/.test(value)) ? 'The access code must contain letters and numbers.'
        : null;
    const mismatch = confirm.length > 0 && confirm !== code;
    const canSave = Boolean(code) && !problem && confirm === code && !saving;

    const save = async (e) => {
        e.preventDefault();
        if (!canSave) return;
        setSaving(true);
        try {
            const res = await axios.put(cfg.endpoint, { code });
            setStatus(res.data.data);
            setCode('');
            setConfirm('');
            toast.success(cfg.saved);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not update the code.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="glass p-6 rounded-3xl border-border space-y-6 max-w-2xl">
            <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-surface-2 text-brand">
                    <KeyRound size={18} aria-hidden="true" />
                </div>
                <div>
                    <h2 className="text-lg font-black text-fg">{cfg.title}</h2>
                    <p className="text-xs text-muted">
                        {cfg.description} It is stored hashed, so it cannot be shown here, only replaced.
                    </p>
                </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                    <dt className="text-[10px] font-black uppercase tracking-widest text-muted">Current source</dt>
                    <dd className="text-fg font-semibold">{status ? `${SOURCE_LABEL[status.source]}${status.alsoEnvironment ? ` and the server setting (${cfg.envName})` : ''}` : 'Unavailable'}</dd>
                </div>
                {status?.updatedAt && (
                    <div>
                        <dt className="text-[10px] font-black uppercase tracking-widest text-muted">Last changed</dt>
                        <dd className="text-fg font-semibold">
                            {formatDateTime(status.updatedAt)}{status.updatedBy?.name ? ` by ${status.updatedBy.name}` : ''}
                        </dd>
                    </div>
                )}
            </dl>

            <form onSubmit={save} className="space-y-4">
                <Input
                    id={`new-${kind}-code`}
                    label="New code"
                    type="password"
                    autoComplete="new-password"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    error={problem || undefined}
                    hint={`At least ${MIN_LENGTH} characters${cfg.lettersAndDigits ? ', with letters and numbers' : ''}.`}
                />
                <Input
                    id={`confirm-${kind}-code`}
                    label="Confirm new code"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    error={mismatch ? 'The codes do not match.' : undefined}
                />
                <Button type="submit" loading={saving} disabled={!canSave} icon={KeyRound}>
                    Update code
                </Button>
            </form>
        </div>
    );
};

export default SignupCodeSettings;
