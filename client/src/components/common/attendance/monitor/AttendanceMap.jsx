import { useState } from 'react';
import { FiExternalLink, FiMap } from 'react-icons/fi';
import { mapBox, mapLink } from '../../../admin/company/locationHooks';
import { tr, useLanguage } from '../../../../i18n';

/**
 * One marker for one captured position. The street map is loaded from openstreetmap.org only after "View on Map" is pressed,
 * because that sends the coordinates to that site. The faint circle is the device's reported accuracy, not a route.
 */
// Metres east and north of the captured point, for a to-scale sketch of it against the configured location.
const offsets = (lat, lon, other) => ({ x: (other.longitude - lon) * 111320 * Math.cos((lat * Math.PI) / 180), y: (other.latitude - lat) * 110540 });

const Plan = ({ lat, lon, accuracy, expected, radius }) => {
    useLanguage();
    const o = offsets(lat, lon, expected);
    const span = Math.max(Math.hypot(o.x, o.y) + radius, radius * 2, accuracy ?? 0, 50);
    const scale = 56 / span;
    const px = 160 - (o.x * scale) / 2; const py = 65 + (o.y * scale) / 2; // centre the pair
    const ex = px + o.x * scale; const ey = py - o.y * scale;
    return (
        <>
            <circle cx={ex} cy={ey} r={Math.max(radius * scale, 3)} fill="var(--cms-success, #0D5F53)" fillOpacity="0.1" stroke="var(--cms-success, #0D5F53)" />
            {accuracy !== null && <circle cx={px} cy={py} r={accuracy * scale} fill="var(--cms-brand, #0A3A34)" fillOpacity="0.12" stroke="var(--cms-brand, #0A3A34)" strokeDasharray="4 3" />}
            <rect x={ex - 5} y={ey - 5} width="10" height="10" fill="var(--cms-success, #0D5F53)" stroke="#fff" strokeWidth="1.5" />
            <circle cx={px} cy={py} r="5" fill="var(--cms-brand, #0A3A34)" stroke="#fff" strokeWidth="2" />
        </>
    );
};

const AttendanceMap = ({ title, latitude, longitude, accuracy, expected, radius }) => {
    useLanguage();
    const [open, setOpen] = useState(false);
    const lat = Number(latitude); const lon = Number(longitude);
    const acc = Number.isFinite(Number(accuracy)) ? Number(accuracy) : null;
    return (
        <div className="flex flex-col gap-2">
            <div className="overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle)">
                {open ? (
                    <iframe title={tr('attendance:AttendanceMap.onOpenstreetmap', { title })} className="block h-52 w-full border-0" loading="lazy" referrerPolicy="no-referrer"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${mapBox(lat, lon, Math.max(acc ?? 50, 50))}&layer=mapnik&marker=${lat},${lon}`} />
                ) : (
                    <svg viewBox="0 0 320 130" role="img" className="block h-auto max-h-40 w-full" aria-label={tr('attendance:AttendanceMap.markerAt', { title, value: lat.toFixed(6), value2: lon.toFixed(6) })}>
                        <defs><pattern id={`att-grid-${title.replace(/\W/g, '')}`} width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--cms-line)" strokeWidth="0.6" /></pattern></defs>
                        <rect width="320" height="130" fill={`url(#att-grid-${title.replace(/\W/g, '')})`} />
                        {expected && radius ? <Plan lat={lat} lon={lon} accuracy={acc} expected={expected} radius={radius} /> : (
                            <>
                                {acc !== null && <circle cx="160" cy="65" r="38" fill="var(--cms-brand, #0A3A34)" fillOpacity="0.12" stroke="var(--cms-brand, #0A3A34)" strokeDasharray="4 3" />}
                                <circle cx="160" cy="65" r="6" fill="var(--cms-brand, #0A3A34)" stroke="#fff" strokeWidth="2" />
                            </>
                        )}
                    </svg>
                )}
            </div>
            {expected && radius && !open && <p className="text-xs text-(--cms-muted)">{tr('attendance:AttendanceMap.recordedPointDashedGpsAccuracy', { name: expected.name, radius })}</p>}
            <div className="flex flex-wrap gap-2">
                <button type="button" className="cms-button" data-variant="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open}><FiMap size={14} aria-hidden="true" />{open ? tr('attendance:AttendanceMap.hideMap') : tr('attendance:AttendanceMap.viewOnMap')}</button>
                <a className="cms-button" data-variant="secondary" href={mapLink(lat, lon)} target="_blank" rel="noopener noreferrer"><FiExternalLink size={14} aria-hidden="true" />{tr('attendance:AttendanceMap.openInOpenstreetmap')}</a>
            </div>
            {open && <p className="text-xs text-(--cms-muted)">{tr('attendance:AttendanceMap.theStreetMapIsLoaded')}</p>}
        </div>
    );
};

export default AttendanceMap;
