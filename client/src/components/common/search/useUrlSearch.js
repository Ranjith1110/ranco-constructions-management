import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/** The `?q=` a search result opened a list page with. `onChange` runs when a new one arrives while the page is already open. */
export function useUrlSearch(onChange) {
    const [params] = useSearchParams();
    const q = params.get('q') ?? '';
    const [seen, setSeen] = useState(q);
    if (q !== seen) {
        setSeen(q);
        onChange(q);
    }
    return q;
}
