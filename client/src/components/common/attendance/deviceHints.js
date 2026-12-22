// The few things the User-Agent header cannot say. No hardware identifiers, and nothing is stored in the browser.
export async function deviceHints() {
    if (typeof navigator === 'undefined') return undefined;
    const hints = { max_touch_points: navigator.maxTouchPoints || 0 };
    const data = navigator.userAgentData;
    if (data) {
        hints.mobile = data.mobile;
        try {
            const high = await data.getHighEntropyValues(['model', 'fullVersionList']);
            if (high.model) hints.model = high.model;
            const own = high.fullVersionList?.find((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand));
            if (own) hints.browser_version = own.version;
        } catch { /* the browser declined; the header alone is used */ }
    }
    return hints;
}
