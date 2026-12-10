import React from 'react';
import PasswordField from './PasswordField';
import { Link } from 'react-router-dom';
import { Loader2, AlertTriangle, RefreshCw, Inbox } from 'lucide-react';

/* -------------------------------------------------------------------------- */
/* Button                                                                     */
/* -------------------------------------------------------------------------- */

const VARIANTS = {
    primary: 'bg-brand hover:bg-brand-hover text-white shadow-glow',
    secondary: 'bg-surface-2 hover:bg-border text-fg border border-border',
    outline: 'border border-border text-fg hover:bg-fg/5',
    danger: 'bg-danger hover:opacity-90 text-white',
    success: 'bg-success hover:opacity-90 text-white',
    ghost: 'text-muted hover:text-fg hover:bg-fg/5',
};

const SIZES = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2.5 text-sm',
    lg: 'px-6 py-3 text-base',
};

export function Button({
    children,
    variant = 'primary',
    size = 'md',
    loading = false,
    icon: Icon,
    className = '',
    disabled,
    ...props
}) {
    return (
        <button
            disabled={disabled || loading}
            className={`inline-flex items-center justify-center gap-2 rounded-xl font-bold transition-all
                active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100
                ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
            {...props}
        >
            {loading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : Icon && <Icon size={16} aria-hidden="true" />}
            {children}
        </button>
    );
}

/* -------------------------------------------------------------------------- */
/* Card                                                                       */
/* -------------------------------------------------------------------------- */

export function Card({ children, className = '', ...props }) {
    return (
        <div className={`bg-surface border border-border rounded-3xl shadow-card ${className}`} {...props}>
            {children}
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* Input / Textarea — always paired with a real <label>                       */
/* -------------------------------------------------------------------------- */

// Password inputs get a show/hide toggle; everything else is a plain input.
const InputControl = (props) => (props.type === 'password' ? <PasswordField {...props} /> : <input {...props} />);

export function Input({ label, id, error, hint, className = '', ...props }) {
    const inputId = id || `input-${label?.toLowerCase().replace(/\s+/g, '-')}`;
    return (
        <div className="space-y-1.5">
            {label && (
                <label htmlFor={inputId} className="block text-xs font-bold text-fg">
                    {label}
                </label>
            )}
            <InputControl
                id={inputId}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
                className={`w-full bg-surface-2 border rounded-xl px-4 py-3 text-sm text-fg placeholder:text-muted
                    outline-none transition-colors focus:border-brand
                    ${error ? 'border-danger' : 'border-border'} ${className}`}
                {...props}
            />
            {error && <p id={`${inputId}-error`} className="text-xs text-danger font-medium">{error}</p>}
            {!error && hint && <p id={`${inputId}-hint`} className="text-xs text-muted">{hint}</p>}
        </div>
    );
}

export function Textarea({ label, id, error, hint, className = '', ...props }) {
    const inputId = id || `textarea-${label?.toLowerCase().replace(/\s+/g, '-')}`;
    return (
        <div className="space-y-1.5">
            {label && (
                <label htmlFor={inputId} className="block text-xs font-bold text-fg">
                    {label}
                </label>
            )}
            <textarea
                id={inputId}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
                className={`w-full bg-surface-2 border rounded-xl px-4 py-3 text-sm text-fg placeholder:text-muted
                    outline-none transition-colors focus:border-brand resize-y min-h-[100px]
                    ${error ? 'border-danger' : 'border-border'} ${className}`}
                {...props}
            />
            {error && <p id={`${inputId}-error`} className="text-xs text-danger font-medium">{error}</p>}
            {!error && hint && <p id={`${inputId}-hint`} className="text-xs text-muted">{hint}</p>}
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* Badge                                                                      */
/* -------------------------------------------------------------------------- */

const TONES = {
    neutral: 'bg-fg/5 text-muted border-border',
    brand: 'bg-brand/10 text-brand border-brand/20',
    success: 'bg-success/10 text-success border-success/20',
    warning: 'bg-warning/10 text-warning border-warning/20',
    danger: 'bg-danger/10 text-danger border-danger/20',
};

export function Badge({ children, tone = 'neutral', className = '' }) {
    return (
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold
            uppercase tracking-wider border ${TONES[tone]} ${className}`}>
            {children}
        </span>
    );
}

/* -------------------------------------------------------------------------- */
/* Async state components                                                     */
/* -------------------------------------------------------------------------- */

export function Skeleton({ className = '' }) {
    return <div className={`animate-pulse bg-fg/5 rounded-2xl ${className}`} aria-hidden="true" />;
}

export function SkeletonList({ count = 4, height = 'h-32', cols = 'md:grid-cols-2' }) {
    return (
        <div className={`grid grid-cols-1 ${cols} gap-6`} role="status" aria-label="Loading">
            <span className="sr-only">Loading…</span>
            {Array.from({ length: count }).map((_, i) => (
                <Skeleton key={i} className={height} />
            ))}
        </div>
    );
}

/**
 * Distinguishes "nothing here" from "still loading" from "it failed" — the app
 * previously showed a blank region for all three.
 */
export function EmptyState({ icon: Icon = Inbox, title, description, action }) {
    return (
        <div className="flex flex-col items-center justify-center text-center py-10 px-6 rounded-3xl border border-dashed border-border">
            <Icon size={44} className="text-muted opacity-40 mb-4" aria-hidden="true" />
            <h3 className="text-base font-bold text-fg">{title}</h3>
            {description && <p className="text-sm text-muted mt-1.5 max-w-sm">{description}</p>}
            {action && (
                <div className="mt-6">
                    {action.to ? (
                        <Link to={action.to}>
                            <Button size="sm">{action.label}</Button>
                        </Link>
                    ) : (
                        <Button size="sm" onClick={action.onClick}>{action.label}</Button>
                    )}
                </div>
            )}
        </div>
    );
}

export function ErrorState({ message, onRetry }) {
    return (
        <div
            role="alert"
            className="flex flex-col items-center justify-center text-center py-10 px-6 rounded-3xl border border-danger/20 bg-danger/5"
        >
            <AlertTriangle size={44} className="text-danger mb-4" aria-hidden="true" />
            <h3 className="text-base font-bold text-fg">Something went wrong</h3>
            <p className="text-sm text-muted mt-1.5 max-w-sm">{message || 'Please try again in a moment.'}</p>
            {onRetry && (
                <div className="mt-6">
                    <Button size="sm" variant="secondary" icon={RefreshCw} onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            )}
        </div>
    );
}
