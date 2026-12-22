import { FiCrosshair } from 'react-icons/fi';
import Input from '../../common/Input';
import LocationMap from './LocationMap';
import { ACCURACY_WARN_M, useCurrentLocation } from './locationHooks';

/** Latitude / longitude / radius inputs with "Use my current location" and the map preview. Shared by the office and the site dialog. */
const LocationFields = ({ values, onChange, limits, disabled }) => {
    const gps = useCurrentLocation();
    const apply = () => { if (gps.result) { onChange({ latitude: String(gps.result.latitude), longitude: String(gps.result.longitude) }); gps.clear(); } };
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Input label="Latitude" inputMode="decimal" value={values.latitude} disabled={disabled} onChange={(e) => onChange({ latitude: e.target.value })} helperText="-90 to 90" />
                <Input label="Longitude" inputMode="decimal" value={values.longitude} disabled={disabled} onChange={(e) => onChange({ longitude: e.target.value })} helperText="-180 to 180" />
                <Input label="Allowed radius (metres)" inputMode="numeric" value={values.radius_m} disabled={disabled} onChange={(e) => onChange({ radius_m: e.target.value })} helperText={limits ? `${limits.radius_min_m} to ${limits.radius_max_m} m. Phone GPS indoors can be off by 50-100 m, so ${limits.radius_default_m} m or more is a sensible start.` : undefined} />
            </div>
            {!disabled && (
                <div className="flex flex-col gap-2">
                    <div><button type="button" className="cms-button" data-variant="secondary" onClick={gps.locate} disabled={gps.busy}><FiCrosshair size={14} aria-hidden="true" />{gps.busy ? 'Finding location…' : 'Use my current location'}</button></div>
                    {gps.error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{gps.error}</p>}
                    {gps.result && (
                        <div role="status" className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[13px]">
                            <p className="font-semibold text-(--cms-ink)">Found {gps.result.latitude}, {gps.result.longitude}{gps.result.accuracy !== null ? ` (accuracy about ${gps.result.accuracy} m)` : ' (accuracy not reported)'}</p>
                            {(gps.result.accuracy === null || gps.result.accuracy > ACCURACY_WARN_M) && <p className="mt-1 text-(--cms-warning)">This reading is not very accurate. Try again outdoors, or check it on the map before using it.</p>}
                            <p className="mt-1 text-(--cms-muted)">Nothing is saved until you press Save.</p>
                            <div className="mt-2 flex gap-2"><button type="button" className="cms-button" data-variant="primary" onClick={apply}>Use these coordinates</button><button type="button" className="cms-button" data-variant="secondary" onClick={gps.clear}>Discard</button></div>
                        </div>
                    )}
                </div>
            )}
            <LocationMap latitude={values.latitude} longitude={values.longitude} radius={values.radius_m} />
        </div>
    );
};

export default LocationFields;
