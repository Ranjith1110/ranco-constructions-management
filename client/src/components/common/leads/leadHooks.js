import { useCallback, useEffect, useRef, useState } from 'react';

export function useDebounced(value, delay = 300) {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(value), delay);
        return () => clearTimeout(timer);
    }, [value, delay]);
    return debounced;
}

/** One toast at a time, shown top-right (see LeadToast). */
export function useLeadToast() {
    const [toast, setToast] = useState(null);
    const timer = useRef(null);
    const notify = useCallback((message, type = 'success') => {
        clearTimeout(timer.current);
        setToast({ message, type });
        timer.current = setTimeout(() => setToast(null), type === 'error' ? 6000 : 3500);
    }, []);
    useEffect(() => () => clearTimeout(timer.current), []);
    return { toast, notify };
}

export const newRequestKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`);
