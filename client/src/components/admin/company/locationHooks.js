import { useCallback, useEffect, useState } from 'react';
import { tr } from '../../../i18n';

// Browser location is requested only when the person presses "Use my current location" - never on page load - and
// it is read once (no watching), shown for review and never saved automatically.
export const ACCURACY_WARN_M = 100;

const MESSAGES = {
    get 1() { return tr('settings:locationHooks.locationPermissionWasDeniedAllow'); },
    get 2() { return tr('settings:locationHooks.theDeviceCouldNotDetermine'); },
    get 3() { return tr('settings:locationHooks.findingTheLocationTookToo'); },
};

export function useCurrentLocation() {
    const [state, setState] = useState({ busy: false, error: '', result: null });
    const locate = useCallback(() => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) { setState({ busy: false, error: tr('common:more.t70006888'), result: null }); return; }
        if (typeof window !== 'undefined' && window.isSecureContext === false) { setState({ busy: false, error: tr('common:more.t23625556'), result: null }); return; }
        setState({ busy: true, error: '', result: null });
        navigator.geolocation.getCurrentPosition(
            (position) => setState({ busy: false, error: '', result: { latitude: Number(position.coords.latitude.toFixed(6)), longitude: Number(position.coords.longitude.toFixed(6)), accuracy: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null } }),
            (error) => setState({ busy: false, error: MESSAGES[error.code] ?? tr('settings:locationHooks.theLocationCouldNotBe'), result: null }),
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
        );
    }, []);
    const clear = useCallback(() => setState({ busy: false, error: '', result: null }), []);
    return { ...state, locate, clear };
}

/** Warns before the tab is closed or reloaded while a form holds unsaved edits. */
export function useUnsavedWarning(dirty) {
    useEffect(() => {
        if (!dirty) return undefined;
        const handler = (event) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [dirty]);
}

export const mapLink = (latitude, longitude) => `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=18/${latitude}/${longitude}`;

/** Bounding box (degrees) that comfortably contains a circle of radiusM metres. */
export function mapBox(latitude, longitude, radiusM) {
    const pad = Math.max(radiusM * 2.2, 150);
    const dLat = pad / 111320;
    const dLon = pad / (111320 * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01));
    return [longitude - dLon, latitude - dLat, longitude + dLon, latitude + dLat].map((n) => n.toFixed(6)).join(',');
}
