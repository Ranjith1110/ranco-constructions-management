import { useEffect, useState } from 'react';
import { tr } from '../../../i18n';

/** Loads an authorised file as a blob and exposes an object URL (photos are behind the session cookie). */
export function useBlobUrl(load, deps) {
    const [state, setState] = useState({ url: null, failed: false });
    useEffect(() => {
        const controller = new AbortController();
        let created = null;
        load(controller.signal).then(
            (blob) => {
                created = URL.createObjectURL(blob);
                setState({ url: created, failed: false });
            },
            (error) => {
                if (error.name !== 'AbortError') setState({ url: null, failed: true });
            },
        );
        return () => {
            controller.abort();
            if (created) URL.revokeObjectURL(created);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    return state;
}

/** Common request-error text for toasts and dialogs. */
export const messageOf = (error) => (error?.status === 409 && error.code === 'STALE_VERSION' ? tr('common:more.t1f24dae2') : (error?.message ?? tr('projects:projectHooks.somethingWentWrongPleaseTry')));

/** Object URL for a local File (photo preview). Created and revoked inside the effect so React StrictMode's mount-cleanup-mount cycle never leaves a revoked URL on screen. */
export function useObjectUrl(file) {
    const [url, setUrl] = useState(null);
    useEffect(() => {
        let cancelled = false;
        let created = null;
        Promise.resolve(file).then((f) => {
            if (cancelled) return;
            created = URL.createObjectURL(f);
            setUrl(created);
        });
        return () => {
            cancelled = true;
            if (created) URL.revokeObjectURL(created);
        };
    }, [file]);
    return url;
}

/** Loads data and exposes { data, error, loading, reload }. Setting state happens in the promise callbacks (never synchronously in the effect). */
export function useResource(load, deps) {
    const [state, setState] = useState({ data: null, error: '', loading: true });
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal).then(
            (data) => setState({ data, error: '', loading: false }),
            (error) => { if (error.name !== 'AbortError') setState((current) => ({ ...current, error: messageOf(error), loading: false })); },
        );
        return () => controller.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, tick]);
    const reload = () => setTick((t) => t + 1);
    return { ...state, reload };
}

/** Generic save helper: runs `work`, reports the server's message in the dialog, closes through `done` on success. */
export function useSubmit(done) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const run = async (work) => {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            await work();
            done();
            setBusy(false); // pages that stay mounted after a successful action must be usable again
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };
    return { busy, error, run, setError };
}

