import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../projects/projectHooks';
import { notificationApi } from './dashboardApi';

const POLL_MS = 30000;
const MAX_POLL_MS = 5 * 60000;
const CHANGED = 'cms:notifications-changed';
const announce = (source) => window.dispatchEvent(new CustomEvent(CHANGED, { detail: source }));

const EMPTY = { items: [], unread: 0, total: 0, page: 1, hasMore: false, filters: { modules: [], types: [] }, error: '' };

/**
 * The signed-in user's notifications. Refreshed when opened, after actions, when the tab becomes visible, and by polling while
 * it is visible. One request at a time; failures back off. Stops when the screen unmounts (including sign-out).
 */
export function useNotificationFeed({ limit = 10, enabled = true, status = '', module = '', type = '', search = '' } = {}) {
    const [state, setState] = useState({ ...EMPTY, loading: enabled, key: '' });
    const [tick, setTick] = useState(0);
    const [pages, setPages] = useState(1);
    const self = useRef(null);
    const key = [status, module, type, search, limit].join('|');
    const [lastKey, setLastKey] = useState(key);
    if (key !== lastKey) { setLastKey(key); setPages(1); }

    useEffect(() => {
        if (!enabled) return undefined;
        const controller = new AbortController();
        let timer = null;
        let wait = POLL_MS;
        const load = async () => {
            clearTimeout(timer);
            if (document.visibilityState === 'visible') {
                try {
                    // Every loaded page is re-read, so polling never drops what "Load more" already showed.
                    let items = [];
                    let last = null;
                    for (let page = 1; page <= pages; page += 1) {
                        last = await notificationApi.list({ page, limit, status, module, type, search }, controller.signal);
                        items = items.concat(last.notifications.filter((n) => !items.some((x) => x.id === n.id)));
                        if (!last.has_more) break;
                    }
                    wait = POLL_MS;
                    setState({ items, unread: last.unread, total: last.total, page: last.page, hasMore: last.has_more, filters: last.filters, loading: false, error: '', key });
                } catch (e) {
                    if (e.name === 'AbortError') return;
                    wait = Math.min(wait * 2, MAX_POLL_MS);
                    setState((s) => ({ ...s, loading: false, error: messageOf(e), key }));
                }
            }
            if (!controller.signal.aborted) timer = setTimeout(load, wait);
        };
        load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [enabled, limit, status, module, type, search, pages, tick, key]);

    useEffect(() => {
        if (!enabled) return undefined;
        const id = {};
        self.current = id;
        const refresh = () => { if (document.visibilityState === 'visible') setTick((t) => t + 1); };
        const changed = (e) => { if (e.detail !== id) setTick((t) => t + 1); };
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        window.addEventListener(CHANGED, changed);
        return () => {
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
            window.removeEventListener(CHANGED, changed);
        };
    }, [enabled]);

    const reload = useCallback(() => setTick((t) => t + 1), []);
    const act = useCallback(async (call) => {
        try {
            await call();
            setTick((t) => t + 1);
            announce(self.current);
        } catch (e) { setState((s) => ({ ...s, error: messageOf(e) })); }
    }, []);
    const markRead = useCallback((id) => act(() => notificationApi.read(id)), [act]);
    const archive = useCallback((id) => act(() => notificationApi.archive(id)), [act]);
    const markAll = useCallback(() => act(() => notificationApi.readAll()), [act]);
    const loadMore = useCallback(() => setPages((p) => p + 1), []);
    return { ...state, loading: state.loading || (enabled && state.key !== key), reload, markRead, archive, markAll, loadMore };
}
