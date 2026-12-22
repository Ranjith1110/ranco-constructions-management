export function sendLogo(res, { stream, size, mime }) {
    res.set({ 'Content-Type': mime, 'Content-Length': size, 'Content-Disposition': 'inline; filename="logo"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    stream.pipe(res);
}
