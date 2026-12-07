import React, { useState } from 'react';
import { Pipette, Ban } from 'lucide-react';

const SWATCHES = ['#7a1f2b', '#c0392b', '#e67e22', '#f2c94c', '#d4af37', '#0f7b4b', '#2e5aac', '#1f2a44', '#6a3d9a', '#f4a6c0', '#f5e6c8', '#ffffff', '#111111'];
const RECENT_KEY = 'lab-recent-colours';

const readRecent = () => {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8); } catch { return []; }
};
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v);

/**
 * A colour control: preset swatches, recent colours, a full picker, a hex box
 * and (in browsers that have it) an eyedropper that picks a colour off the screen.
 */
export default function ColorField({ label, value, onChange, allowNone = false }) {
    const [recent, setRecent] = useState(readRecent);
    const [hex, setHex] = useState(null);
    const remember = (c) => {
        if (!isHex(c)) return;
        const next = [c, ...recent.filter((x) => x.toLowerCase() !== c.toLowerCase())].slice(0, 8);
        setRecent(next);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    };
    const pick = (c) => { onChange(c); remember(c); };
    const eyedrop = async () => {
        try {
            const r = await new window.EyeDropper().open();
            pick(r.sRGBHex);
        } catch { /* cancelled */ }
    };
    const dot = 'w-5 h-5 rounded-full border border-border shrink-0';
    return (
        <div className="space-y-1.5">
            {label && <p className="text-[10px] font-bold text-muted">{label}</p>}
            <div className="flex flex-wrap gap-1">
                {allowNone && (
                    <button type="button" onClick={() => onChange('')} aria-label="No colour" title="No colour" className={`${dot} grid place-items-center text-muted ${!value ? 'ring-2 ring-brand' : ''}`}><Ban size={12} /></button>
                )}
                {SWATCHES.map((c) => (
                    <button key={c} type="button" onClick={() => pick(c)} aria-label={`Colour ${c}`} title={c}
                        className={`${dot} ${value?.toLowerCase() === c ? 'ring-2 ring-brand' : ''}`} style={{ background: c }} />
                ))}
            </div>
            {recent.length > 0 && (
                <div className="flex flex-wrap gap-1 items-center">
                    <span className="text-[9px] text-muted mr-0.5">Recent</span>
                    {recent.map((c) => <button key={c} type="button" onClick={() => pick(c)} aria-label={`Recent colour ${c}`} title={c} className="w-4 h-4 rounded-full border border-border" style={{ background: c }} />)}
                </div>
            )}
            <div className="flex items-center gap-1.5">
                <input type="color" value={isHex(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value, { coalesce: true })} onBlur={(e) => remember(e.target.value)}
                    aria-label={`${label || 'Colour'}: pick any colour`} className="w-8 h-7 rounded border border-border bg-transparent shrink-0" />
                <input value={hex ?? (value || '')} placeholder="#000000" aria-label={`${label || 'Colour'} hex code`}
                    onChange={(e) => setHex(e.target.value)}
                    onBlur={() => { if (hex !== null && isHex(hex.trim())) pick(hex.trim().toLowerCase()); setHex(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                    className="min-w-0 flex-1 bg-surface-2 border border-border rounded-lg px-2 py-1 text-xs font-mono outline-none focus:border-brand" />
                {typeof window !== 'undefined' && 'EyeDropper' in window && (
                    <button type="button" onClick={eyedrop} aria-label="Pick a colour from the screen" title="Pick a colour from the screen" className="w-7 h-7 grid place-items-center rounded-lg border border-border text-muted hover:text-fg hover:border-brand shrink-0"><Pipette size={13} /></button>
                )}
            </div>
        </div>
    );
}
