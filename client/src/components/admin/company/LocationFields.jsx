import { FiCrosshair } from 'react-icons/fi';
import Input from '../../common/Input';
import LocationMap from './LocationMap';
import { ACCURACY_WARN_M, useCurrentLocation } from './locationHooks';
import { tr, useLanguage } from '../../../i18n';

/** Latitude / longitude / radius inputs with "Use my current location" and the map preview. Shared by the office and the site dialog. */
const LocationFields = ({ values, onChange, limits, disabled }) => {
    useLanguage();
    const gps = useCurrentLocation();
    const apply = () => { if (gps.result) { onChange({ latitude: String(gps.result.latitude), longitude: String(gps.result.longitude) }); gps.clear(); } };
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Input label={tr('settings:LocationFields.latitude')} inputMode="decimal" value={values.latitude} disabled={disabled} onChange={(e) => onChange({ latitude: e.target.value })} helperText="-90 to 90" />
                <Input label={tr('settings:LocationFields.longitude')} inputMode="decimal" value={values.longitude} disabled={disabled} onChange={(e) => onChange({ longitude: e.target.value })} helperText="-180 to 180" />
                <Input label={tr('settings:LocationFields.allowedRadiusMetres')} inputMode="numeric" value={values.radius_m} disabled={disabled} onChange={(e) => onChange({ radius_m: e.target.value })} helperText={limits ? tr('common:more.t22bb7606', { radius_min_m: limits.radius_min_m, radius_max_m: limits.radius_max_m, radius_default_m: limits.radius_default_m }) : undefined} />
            </div>
            {!disabled && (
                <div className="flex flex-col gap-2">
                    <div><button type="button" className="cms-button" data-variant="secondary" onClick={gps.locate} disabled={gps.busy}><FiCrosshair size={14} aria-hidden="true" />{gps.busy ? tr('settings:LocationFields.findingLocation') : tr('settings:LocationFields.useMyCurrentLocation')}</button></div>
                    {gps.error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{gps.error}</p>}
                    {gps.result && (
                        <div role="status" className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[13px]">
                            <p className="font-semibold text-(--cms-ink)">{gps.result.accuracy !== null ? tr('settings:msg.foundAccuracy', { lat: gps.result.latitude, lon: gps.result.longitude, m: gps.result.accuracy }) : tr('settings:msg.foundNoAccuracy', { lat: gps.result.latitude, lon: gps.result.longitude })}</p>
                            {(gps.result.accuracy === null || gps.result.accuracy > ACCURACY_WARN_M) && <p className="mt-1 text-(--cms-warning)">{tr('settings:LocationFields.thisReadingIsNotVery')}</p>}
                            <p className="mt-1 text-(--cms-muted)">{tr('settings:LocationFields.nothingIsSavedUntilYou')}</p>
                            <div className="mt-2 flex gap-2"><button type="button" className="cms-button" data-variant="primary" onClick={apply}>{tr('settings:LocationFields.useTheseCoordinates')}</button><button type="button" className="cms-button" data-variant="secondary" onClick={gps.clear}>{tr('settings:LocationFields.discard')}</button></div>
                        </div>
                    )}
                </div>
            )}
            <LocationMap latitude={values.latitude} longitude={values.longitude} radius={values.radius_m} />
        </div>
    );
};

export default LocationFields;
