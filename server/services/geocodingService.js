// Reverse geocoding (coordinates -> estimated address). One place for the provider, timeout, pacing, cache and failure states.
// Only the latitude and longitude are sent; never a name, email or user id. Configuration is server side:
//   GEOCODER_PROVIDER   nominatim (default, OpenStreetMap's free service) | off
//   GEOCODER_URL        override for a self-hosted or compatible endpoint
//   GEOCODER_CONTACT    contact email or URL sent in the User-Agent, as the public service's usage policy asks
// The public service allows about one request a second, which the queue below respects. A failure never affects attendance.
const DEFAULT_URL = 'https://nominatim.openstreetmap.org/reverse';
const TIMEOUT_MS = 4000;
const GAP_MS = 1100;
const MAX_QUEUE = 20;
const CACHE_MAX = 500;

const cache = new Map();
let chain = Promise.resolve();
let queued = 0;
let lastCall = 0;
let fetcher = (...args) => fetch(...args);

/** Test seam: replaces the network call and clears the cache. */
export function setGeocoderForTests(fn) { fetcher = fn ?? ((...args) => fetch(...args)); cache.clear(); lastCall = 0; }

export const geocoderProvider = () => {
    const set = process.env.GEOCODER_PROVIDER?.trim().toLowerCase();
    if (set) return set === 'nominatim' ? 'nominatim' : 'off';
    return process.env.NODE_ENV === 'test' ? 'off' : 'nominatim';
};

const clip = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/** Keeps only the parts the provider actually returned; nothing is guessed. */
function components(a = {}) {
    const pick = (...keys) => clip(keys.map((k) => a[k]).find(Boolean), 120);
    const parts = {
        name: pick('building', 'amenity', 'office', 'shop', 'house_name'), road: pick('road', 'pedestrian', 'footway'),
        locality: pick('neighbourhood', 'hamlet', 'quarter'), area: pick('suburb', 'village', 'residential'),
        city: pick('city', 'town', 'municipality'), district: pick('state_district', 'county', 'city_district'),
        state: pick('state'), postal_code: pick('postcode'), country: pick('country'),
    };
    return Object.fromEntries(Object.entries(parts).filter(([, v]) => v));
}

async function call(lat, lon) {
    const wait = lastCall + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const url = new URL(process.env.GEOCODER_URL || DEFAULT_URL);
    url.search = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lon), zoom: '18', addressdetails: '1' }).toString();
    const contact = process.env.GEOCODER_CONTACT ? ` (${process.env.GEOCODER_CONTACT.slice(0, 100)})` : '';
    const response = await fetcher(url.toString(), { headers: { 'User-Agent': `RancoConstructionManagement/1.0${contact}`, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 429) return { status: 'failed', reason: 'rate_limited' };
    if (!response.ok) return { status: 'failed', reason: 'provider_error' };
    const body = await response.json();
    const address = clip(body?.display_name, 500);
    if (!address) return { status: 'failed', reason: 'no_address' };
    return { status: 'resolved', address, components: components(body.address) };
}

/** Resolves one reading. Always returns a result object; never throws. */
export async function reverseGeocode(latitude, longitude) {
    const lat = Number(latitude); const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { status: 'failed', reason: 'invalid_coordinates' };
    const provider = geocoderProvider();
    if (provider === 'off') return { status: 'disabled' };
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    if (cache.has(key)) return { ...cache.get(key) };
    if (queued >= MAX_QUEUE) return { status: 'failed', reason: 'busy' };
    queued += 1;
    const job = chain.then(() => call(lat, lon)).catch(() => ({ status: 'failed', reason: 'unreachable' }));
    chain = job;
    const result = { ...(await job), provider, resolved_at: new Date().toISOString() };
    queued -= 1;
    if (result.status === 'resolved') {
        cache.set(key, result);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return { ...result };
}
