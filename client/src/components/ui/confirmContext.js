import { createContext, useContext } from 'react';

// Shared by ConfirmProvider (which renders the dialog) and useConfirm.
export const ConfirmContext = createContext(null);

export function useConfirm() {
    const ctx = useContext(ConfirmContext);
    // Outside the provider (e.g. isolated tests) fall back to the browser dialog.
    return ctx || ((opts) => Promise.resolve(window.confirm(typeof opts === 'string' ? opts : opts.message)));
}
