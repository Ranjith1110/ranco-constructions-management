// One-shot device location for a check-in or check-out. It is asked for only when the person presses the button (never on page
// load), read once (no watching, no background tracking) with a fresh reading (maximumAge 0), and sent only with that request.
// Nothing is remembered in the browser. A reading that fails is reported, never replaced with other coordinates.
const MESSAGES = {
    denied: 'Location permission was denied. Allow location access for this site in your browser settings, then retry.',
    unavailable: 'Your device could not determine its location. Move somewhere with a clearer GPS signal, then retry.',
    timeout: 'Finding your location took too long. Try again, ideally outdoors or near a window.',
    unsupported: 'This browser does not support location.',
    insecure: 'Browsers only share location on secure (https) pages. Open the app over https and retry.',
};
const KIND = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

const fail = (kind) => Object.assign(new Error(MESSAGES[kind] ?? MESSAGES.unavailable), { kind, isLocation: true });

export function readPosition() {
    return new Promise((resolve, reject) => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(fail('unsupported')); return; }
        if (typeof window !== 'undefined' && window.isSecureContext === false) { reject(fail('insecure')); return; }
        navigator.geolocation.getCurrentPosition(
            (p) => {
                const { latitude, longitude, accuracy } = p.coords;
                if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) { reject(fail('unavailable')); return; }
                resolve({
                    latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)),
                    accuracy_m: Number.isFinite(accuracy) ? Math.round(accuracy * 10) / 10 : undefined,
                    location_captured_at: new Date(Number.isFinite(p.timestamp) ? p.timestamp : Date.now()).toISOString(),
                });
            },
            (error) => reject(fail(KIND[error.code] ?? 'unavailable')),
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
        );
    });
}
