import React, { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { toast } from 'react-hot-toast';
import { Save, KeyRound, User as UserIcon, Palette, Globe2 } from 'lucide-react';

import axios from '../../api/axios';
import { setCredentials } from '../../store/slices/authSlice';
import { useTheme } from '../../context/ThemeContext';
import { Button, Card, Badge, Input } from '../../components/ui';
import PasswordChecklist from '../../components/ui/PasswordChecklist';
import { isStrongPassword } from '../../utils/passwordPolicy';
import RegionPicker from '../../components/RegionPicker';

/**
 * Account settings.
 *
 * The previous version showed "Account settings saved successfully!" without
 * making any request at all — the form was purely decorative and no
 * profile-update endpoint existed on the server.
 */
export default function Settings({ user }) {
    const dispatch = useDispatch();
    const { toggleTheme, isDark } = useTheme();

    const [profile, setProfile] = useState({ name: user?.name || '', email: user?.email || '' });
    const [profileErrors, setProfileErrors] = useState({});
    const [savingProfile, setSavingProfile] = useState(false);

    const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
    const [pwErrors, setPwErrors] = useState({});
    const [savingPw, setSavingPw] = useState(false);
    // Accounts made with Google have no password until they set one here.
    const [hasPassword, setHasPassword] = useState(true);
    useEffect(() => {
        axios.get('/auth/password').then((r) => setHasPassword(r.data.data?.hasPassword !== false)).catch(() => {});
    }, []);

    const saveProfile = async (e) => {
        e.preventDefault();
        const errs = {};
        if (profile.name.trim().length < 2) errs.name = 'Name must be at least 2 characters.';
        if (!/^\S+@\S+\.\S+$/.test(profile.email)) errs.email = 'Enter a valid email address.';
        setProfileErrors(errs);
        if (Object.keys(errs).length) return;

        setSavingProfile(true);
        try {
            const res = await axios.put('/auth/profile', {
                name: profile.name.trim(),
                email: profile.email.trim(),
            });
            // Keep the store in sync so the navbar and dashboards update too.
            dispatch(setCredentials({ user: res.data.user }));
            toast.success(res.data.message || 'Profile updated.');
        } catch (err) {
            const data = err.response?.data;
            if (data?.errors?.length) setProfileErrors(Object.fromEntries(data.errors.map(x => [x.path, x.message])));
            toast.error(data?.message || 'Could not update your profile.');
        } finally {
            setSavingProfile(false);
        }
    };

    const savePassword = async (e) => {
        e.preventDefault();
        const errs = {};
        if (hasPassword && !pw.currentPassword) errs.currentPassword = 'Enter your current password.';
        if (!isStrongPassword(pw.newPassword, { name: user?.name, email: user?.email })) errs.newPassword = 'Choose a stronger password: it must meet every rule below.';
        else if (pw.newPassword === pw.currentPassword) errs.newPassword = 'The new password must be different from the current one.';
        if (pw.newPassword !== pw.confirmPassword) errs.confirmPassword = 'The passwords do not match.';
        setPwErrors(errs);
        if (Object.keys(errs).length) return;

        setSavingPw(true);
        try {
            const res = await axios.put('/auth/password', {
                ...(hasPassword ? { currentPassword: pw.currentPassword } : {}),
                newPassword: pw.newPassword,
            });
            toast.success(res.data.message || 'Password changed.', { duration: 6000 });
            setHasPassword(true);
            setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
        } catch (err) {
            const data = err.response?.data;
            if (data?.errors?.length) setPwErrors(Object.fromEntries(data.errors.map(x => [x.path, x.message])));
            toast.error(data?.message || 'Could not change your password.');
        } finally {
            setSavingPw(false);
        }
    };

    return (
        <div className="min-h-screen bg-bg text-fg space-y-6 px-4 md:px-6 py-6 max-w-3xl mx-auto">
            <header className="space-y-1 border-b border-border pb-6">
                <Badge tone="brand">Account</Badge>
                <h1 className="text-3xl md:text-4xl font-black tracking-tight">Settings</h1>
                <p className="text-sm text-muted">Manage your profile, region and currency, password and appearance.</p>
            </header>

            {/* Profile */}
            <Card className="p-6 space-y-6">
                <div className="flex items-center gap-6">
                    <div className="w-20 h-20 rounded-2xl grad-primary text-white flex items-center justify-center text-3xl font-black shrink-0">
                        {(profile.name || 'U').charAt(0).toUpperCase()}
                    </div>
                    <div className="space-y-1 min-w-0">
                        <h2 className="text-xl font-bold truncate">{profile.name || 'Your name'}</h2>
                        <p className="text-xs text-muted font-mono truncate" title={profile.email}>{profile.email}</p>
                        <Badge tone="success">{({ customer: 'Organizer', provider: 'Vendor', admin: 'Admin', superadmin: 'Super admin' }[user?.role] || user?.role)}</Badge>
                    </div>
                </div>

                <form onSubmit={saveProfile} className="space-y-4 pt-4 border-t border-border">
                    <h3 className="text-sm font-bold flex items-center gap-2">
                        <UserIcon size={14} aria-hidden="true" /> Profile
                    </h3>
                    <Input
                        label="Display name"
                        value={profile.name}
                        onChange={(e) => setProfile(p => ({ ...p, name: e.target.value }))}
                        error={profileErrors.name}
                        maxLength={50}
                    />
                    <Input
                        label="Email address"
                        type="email"
                        value={profile.email}
                        onChange={(e) => setProfile(p => ({ ...p, email: e.target.value }))}
                        error={profileErrors.email}
                        hint="You sign in with this address."
                    />
                    <Button type="submit" icon={Save} loading={savingProfile}>Save changes</Button>
                </form>
            </Card>

            {/* Region and currency */}
            <Card className="p-6 space-y-4">
                <h3 className="text-sm font-bold flex items-center gap-2">
                    <Globe2 size={14} aria-hidden="true" /> Region and currency
                </h3>
                <RegionPicker />
            </Card>

            {/* Password */}
            <Card className="p-6 space-y-4">
                <h3 className="text-sm font-bold flex items-center gap-2">
                    <KeyRound size={14} aria-hidden="true" /> {hasPassword ? 'Change password' : 'Set a password'}
                </h3>
                {!hasPassword && (
                    <p className="text-xs text-muted">
                        You signed up with Google, so your account has no password yet. Set one to also sign in
                        with <b className="text-fg">{user?.email}</b> and a password. Google sign-in keeps working.
                    </p>
                )}
                <form onSubmit={savePassword} className="space-y-4">
                    {hasPassword && <Input
                        label="Current password"
                        type="password"
                        autoComplete="current-password"
                        value={pw.currentPassword}
                        onChange={(e) => setPw(p => ({ ...p, currentPassword: e.target.value }))}
                        error={pwErrors.currentPassword}
                    />}
                    <Input
                        label="New password"
                        type="password"
                        autoComplete="new-password"
                        value={pw.newPassword}
                        onChange={(e) => setPw(p => ({ ...p, newPassword: e.target.value }))}
                        error={pwErrors.newPassword}
                    />
                    <PasswordChecklist password={pw.newPassword} name={user?.name} email={user?.email} />
                    <Input
                        label="Confirm new password"
                        type="password"
                        autoComplete="new-password"
                        value={pw.confirmPassword}
                        onChange={(e) => setPw(p => ({ ...p, confirmPassword: e.target.value }))}
                        error={pwErrors.confirmPassword}
                    />
                    <Button type="submit" variant="secondary" icon={KeyRound} loading={savingPw}>
                        {hasPassword ? 'Change password' : 'Set password'}
                    </Button>
                </form>
            </Card>

            {/* Appearance */}
            <Card className="p-6 space-y-4">
                <h3 className="text-sm font-bold flex items-center gap-2">
                    <Palette size={14} aria-hidden="true" /> Appearance
                </h3>
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <p className="text-sm font-semibold">Theme</p>
                        <p className="text-xs text-muted">
                            Currently {isDark ? 'dark' : 'light'}. Defaults to your system preference.
                        </p>
                    </div>
                    <Button variant="secondary" onClick={toggleTheme}>
                        Switch to {isDark ? 'light' : 'dark'}
                    </Button>
                </div>
            </Card>
        </div>
    );
}
