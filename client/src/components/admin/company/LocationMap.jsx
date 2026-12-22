import { useState } from 'react';
import { FiExternalLink, FiMap } from 'react-icons/fi';
import { mapBox, mapLink } from './locationHooks';

/**
 * Map preview without a mapping dependency. The schematic always works offline: it draws the marker and the allowed radius to
 * scale. "Check on map" additionally loads an OpenStreetMap view - only after the button is pressed, because that sends the
 * coordinates to openstreetmap.org.
 */
const LocationMap = ({ latitude, longitude, radius, unavailableText = 'Enter valid coordinates to see the preview.' }) => {
    const [showMap, setShowMap] = useState(false);
    const lat = Number(latitude); const lon = Number(longitude); const r = Number(radius);
    const valid = latitude !== '' && longitude !== '' && Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
    if (!valid) return <div className="flex min-h-40 items-center justify-center rounded-lg border border-dashed border-(--cms-line) bg-(--cms-subtle) p-4 text-center text-sm text-(--cms-muted)">{unavailableText}</div>;
    const radiusOk = Number.isFinite(r) && r > 0;
    // Schematic scale: the circle always fills the view; the label states the real distance.
    const label = radiusOk ? (r >= 1000 ? `${(r / 1000).toFixed(r % 1000 ? 1 : 0)} km` : `${Math.round(r)} m`) : '';
    return (
        <div className="flex flex-col gap-2">
            <div className="relative overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle)">
                {showMap ? (
                    <iframe title="Location on OpenStreetMap" className="block h-64 w-full border-0" loading="lazy" referrerPolicy="no-referrer"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${mapBox(lat, lon, radiusOk ? r : 100)}&layer=mapnik&marker=${lat},${lon}`} />
                ) : (
                    <svg viewBox="0 0 320 200" role="img" className="block h-auto max-h-64 w-full" aria-label={`Map preview: marker at ${lat.toFixed(6)}, ${lon.toFixed(6)}${radiusOk ? ` with an allowed radius of ${label}` : ''}`}>
                        <defs><pattern id="cms-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--cms-line)" strokeWidth="0.6" /></pattern></defs>
                        <rect width="320" height="200" fill="url(#cms-grid)" />
                        {radiusOk && <circle cx="160" cy="100" r="78" fill="var(--cms-brand, #2C59A0)" fillOpacity="0.14" stroke="var(--cms-brand, #2C59A0)" strokeWidth="1.5" strokeDasharray="5 4" />}
                        <circle cx="160" cy="100" r="6" fill="var(--cms-brand, #2C59A0)" stroke="#fff" strokeWidth="2" />
                        {radiusOk && <><line x1="160" y1="100" x2="238" y2="100" stroke="var(--cms-brand, #2C59A0)" strokeWidth="1" /><text x="199" y="94" textAnchor="middle" fontSize="11" fill="var(--cms-ink)">{label}</text></>}
                        <text x="12" y="20" fontSize="11" fill="var(--cms-muted)">N ↑</text>
                    </svg>
                )}
            </div>
            <p className="text-xs text-(--cms-muted)"><span className="tabular-nums">{lat.toFixed(6)}, {lon.toFixed(6)}</span>{radiusOk ? ` · allowed radius ${label}` : ''}. The schematic is drawn to the radius; it is not a street map.</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className="cms-button" data-variant="secondary" onClick={() => setShowMap((v) => !v)}><FiMap size={14} aria-hidden="true" />{showMap ? 'Hide street map' : 'Check on map'}</button>
                <a className="cms-button" data-variant="secondary" href={mapLink(lat, lon)} target="_blank" rel="noopener noreferrer"><FiExternalLink size={14} aria-hidden="true" />Open in OpenStreetMap</a>
            </div>
            {showMap && <p className="text-xs text-(--cms-muted)">The street map is loaded from openstreetmap.org, which receives these coordinates.</p>}
        </div>
    );
};

export default LocationMap;
