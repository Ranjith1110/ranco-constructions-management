// Describes the browser used for an attendance press, from the request's User-Agent header plus the few Client Hints the page
// sends. Everything here is browser-reported and can be incomplete or altered; no hardware identifier or fingerprint is read.
const clip = (value, max = 60) => {
    if (typeof value !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const clean = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
    return clean || null;
};
const match = (ua, re) => ua.match(re)?.[1]?.replace(/_/g, '.') ?? null;

const BROWSERS = [
    ['Edge', /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/], ['Opera', /(?:OPR|OPiOS)\/([\d.]+)/], ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+).*Safari\//],
];

export function describeDevice(userAgent, hints = {}) {
    const ua = String(userAgent ?? '').slice(0, 500);
    const h = hints && typeof hints === 'object' ? hints : {};
    let os = null; let osVersion = null;
    if (/Android/.test(ua)) { os = 'Android'; osVersion = match(ua, /Android ([\d.]+)/); }
    else if (/iPhone|iPad|iPod/.test(ua)) { os = /iPad/.test(ua) ? 'iPadOS' : 'iOS'; osVersion = match(ua, /OS (\d+[_\d]*)/); }
    else if (/Windows/.test(ua)) os = 'Windows';
    else if (/CrOS/.test(ua)) os = 'ChromeOS';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    // iPadOS Safari presents itself as a Mac; a touch screen on a "Mac" is an iPad.
    const ipadAsMac = os === 'macOS' && Number(h.max_touch_points) > 1;
    if (ipadAsMac) os = 'iPadOS';
    const found = BROWSERS.find(([, re]) => re.test(ua));
    let type = null;
    if (ipadAsMac || /iPad|Tablet/.test(ua) || (os === 'Android' && !/Mobile/.test(ua))) type = 'Tablet';
    else if (/Mobi|iPhone|iPod|Android/.test(ua) || h.mobile === true) type = 'Mobile';
    else if (os) type = 'Desktop';
    // Android's reduced User-Agent reports the model as "K"; only a model the browser states through Client Hints is kept.
    const model = clip(h.model);
    const version = clip(h.browser_version, 30) ?? (found ? ua.match(found[1])[1] : null);
    if (!type && !os && !found) return null;
    return { type, os, os_version: os === 'Android' && osVersion === '10' && !model ? null : osVersion, browser: found?.[0] ?? null, browser_version: version, model, source: 'browser' };
}
