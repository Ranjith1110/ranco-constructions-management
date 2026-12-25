import { tv } from '../../../../i18n/values';
import { Badge, Dialog, ErrorNotice } from '../../projects/projectUi';
import { useResource } from '../../projects/projectHooks';
import { toLabel } from '../../formatLabel';
import { attendanceApi } from '../attendanceApi';
import { LOCATION_LABEL, formatClock, formatDuration, longDate } from '../attendanceFormat';
import AttendanceMap from './AttendanceMap';
import { tr, useLanguage } from '../../../../i18n';

const FENCE_LABEL = {
    within: ['Within permitted location', 'success'], outside: ['Outside permitted location', 'warning'], not_required: ['Not required', 'neutral'],
    configuration_missing: ['Configuration missing', 'warning'], location_unavailable: ['Location unavailable', 'warning'],
    accuracy_insufficient: ['Accuracy insufficient', 'warning'], exception_approved: ['Exception approved', 'info'], historical: ['Historical information unavailable', 'neutral'],
};
const PART_LABEL = { get name() { return tr('attendance:AttendanceDetailDialog.buildingOrPlace'); }, get road() { return tr('attendance:AttendanceDetailDialog.street'); }, get locality() { return tr('attendance:AttendanceDetailDialog.locality'); }, get area() { return tr('attendance:AttendanceDetailDialog.area'); }, get city() { return tr('common:shared.city'); }, get district() { return tr('attendance:AttendanceDetailDialog.district'); }, get state() { return tr('common:shared.state'); }, get postal_code() { return tr('common:shared.postalCode'); }, get country() { return tr('attendance:AttendanceDetailDialog.country'); } };
const roleText = (r) => r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const metres = (value) => (value === null || value === undefined ? '—' : value >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${Math.round(value)} m`);

const Row = ({ label, children, wide }) => {
    useLanguage();
    return <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}><dt className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</dt><dd className="m-0 mt-0.5 break-words text-[13px] font-medium text-(--cms-ink)">{children}</dd></div>;
};

const Address = ({ event }) => {
    useLanguage();
    if (!event.location_recorded) return tr('attendance:AttendanceDetailDialog.locationNotRecorded');
    const geo = event.geocode;
    if (geo?.status !== 'resolved') {
        return <>{event.address && <span className="block">{tr('attendance:AttendanceDetailDialog.savedPlace', { address: event.address })}</span>}<span className="text-(--cms-muted)">{tr('attendance:AttendanceDetailDialog.addressUnavailableLocationCoordinatesRecorded')}</span></>;
    }
    const parts = Object.entries(PART_LABEL).filter(([key]) => geo.components?.[key]);
    return (
        <>
            {event.address && <span className="block">{tr('attendance:AttendanceDetailDialog.savedPlace', { address: event.address })}</span>}
            <span className="block">{geo.address}</span>
            <span className="block text-xs text-(--cms-muted)">{tr('attendance:AttendanceDetailDialog.estimatedFromGpsOpenstreetmapContributors')}</span>
            {parts.length > 0 && (
                <details className="mt-1 text-xs"><summary className="cursor-pointer text-(--cms-muted)">{tr('attendance:AttendanceDetailDialog.addressParts')}</summary>
                    <ul className="m-0 mt-1 list-none p-0">{parts.map(([key, label]) => <li key={key}><span className="text-(--cms-muted)">{tv(label)}:</span> {geo.components[key]}</li>)}</ul>
                </details>
            )}
        </>
    );
};

const Device = ({ device }) => {
    useLanguage();
    if (!device) return tr('attendance:AttendanceDetailDialog.deviceInformationNotRecorded');
    const lines = [['Type', device.type], ['System', [device.os, device.os_version].filter(Boolean).join(' ')], ['Browser', [device.browser, device.browser_version].filter(Boolean).join(' ')], ['Model', device.model]].filter(([, value]) => value);
    return <>{lines.map(([label, value]) => <span key={label} className="block">{tv(label)}: {value}</span>)}<span className="block text-xs text-(--cms-muted)">{tr('attendance:AttendanceDetailDialog.reportedByTheBrowser')}</span></>;
};

const Block = ({ title, event, tz }) => {
    useLanguage();
    const fence = event?.fence;
    const [fenceText, fenceTone] = FENCE_LABEL[fence?.result ?? 'historical'];
    return (
        <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-(--cms-line) p-3" aria-label={title}>
            <h3 className="text-sm font-bold text-(--cms-ink)">{tr('attendance:AttendanceDetailDialog.details', { title })}</h3>
            {!event ? <p className="text-[13px] text-(--cms-muted)">{title === 'Check-out' ? tr('attendance:AttendanceDetailDialog.notCheckedOut') : tr('attendance:AttendanceDetailDialog.noCheckIn')}</p> : (
                <>
                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Row label={tr('attendance:AttendanceDetailDialog.time')}>{formatClock(event.at, tz)}</Row>
                        <Row label={tr('attendance:AttendanceDetailDialog.readingTaken')}>{event.captured_at ? `${formatClock(event.captured_at, tz)} (device clock)` : tr('common:shared.notRecorded')}</Row>
                        <Row label={tr('common:shared.address')} wide><Address event={event} /></Row>
                        {event.location_recorded && <Row label={tr('attendance:AttendanceDetailDialog.coordinates')}><span className="tabular-nums">{event.latitude.toFixed(6)}, {event.longitude.toFixed(6)}</span></Row>}
                        {event.location_recorded && <Row label={tr('attendance:AttendanceDetailDialog.gpsAccuracy')}>{event.accuracy_m === null || event.accuracy_m === undefined ? tr('attendance:AttendanceDetailDialog.notReported') : `about ${Math.round(event.accuracy_m)} m`}</Row>}
                        <Row label={tr('attendance:AttendanceDetailDialog.device')} wide><Device device={event.device} /></Row>
                        <Row label={tr('attendance:AttendanceDetailDialog.geofenceStatus')} wide><Badge tone={fenceTone}>{fenceText}</Badge></Row>
                        {fence && <Row label={tr('attendance:AttendanceDetailDialog.expectedLocation')}>{fence.expected?.name ?? tr('attendance:AttendanceDetailDialog.noneSaved')}</Row>}
                        {fence?.expected && <Row label={tr('attendance:AttendanceDetailDialog.distanceAllowedRadius')}>{metres(fence.distance_m)} / {metres(fence.radius_m)}</Row>}
                        {event.location_type && <Row label={tr('attendance:AttendanceDetailDialog.recordedAs')}>{LOCATION_LABEL[event.location_type]}</Row>}
                    </dl>
                    {event.location_recorded && <AttendanceMap title={tr('attendance:AttendanceDetailDialog.location', { title })} latitude={event.latitude} longitude={event.longitude} accuracy={event.accuracy_m} expected={fence?.expected} radius={fence?.radius_m} />}
                </>
            )}
        </section>
    );
};

/** One person's day (their own when no userId is given). Check-in and check-out are separate; there is no movement history to show. */
const AttendanceDetailDialog = ({ userId, date, onClose }) => {
    useLanguage();
    const { data, error, reload } = useResource((signal) => (userId ? attendanceApi.monitorDetail(userId, date, signal) : attendanceApi.myDay(date, signal)), [userId, date]);
    return (
        <Dialog id="attendance-detail" title={tr('attendance:AttendanceDetailDialog.attendanceDetails')} wide="xl" onClose={onClose} footer={<button type="button" className="cms-button" data-variant="secondary" onClick={onClose}>{tr('common:shared.close')}</button>}>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                <div className="flex flex-col gap-3">
                    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Row label={tr('attendance:AttendanceDetailDialog.employee')}>{data.employee.name}</Row>
                        <Row label={tr('common:shared.role')}>{toLabel(roleText(data.employee.role))}</Row>
                        <Row label={tr('common:shared.project')}>{data.employee.project_name ?? '—'}</Row>
                        <Row label={tr('common:shared.date')}>{longDate(data.date)}</Row>
                        <Row label={tr('common:shared.status')}><Badge tone={data.status.state === 'working' ? 'success' : data.status.state === 'missing_checkout' ? 'warning' : 'neutral'}>{tv(data.status.label)}</Badge></Row>
                        <Row label={tr('attendance:AttendanceDetailDialog.totalTime')}>{data.duration_seconds === null ? (data.check_in && !data.check_out ? tr('attendance:AttendanceDetailDialog.inProgressOrNoCheck') : '—') : formatDuration(data.duration_seconds)}</Row>
                    </dl>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <Block title={tr('attendance:AttendanceDetailDialog.checkIn')} event={data.check_in} tz={data.timezone} />
                        <Block title={tr('attendance:AttendanceDetailDialog.checkOut')} event={data.check_out} tz={data.timezone} />
                    </div>
                    {(data.exception || data.correction || data.status.flags.length > 0) && (
                        <div className="rounded-lg border border-(--cms-line) p-3 text-[13px] text-(--cms-ink-2)">
                            <h3 className="text-sm font-bold text-(--cms-ink)">{tr('attendance:AttendanceDetailDialog.exceptionsAndRemarks')}</h3>
                            {data.exception && <p className="mt-1">{tr('attendance:AttendanceDetailDialog.approvedSiteVisit', { purpose: data.exception.purpose, location_text: data.exception.location_text })}</p>}
                            {data.correction && <p className="mt-1">{tr('attendance:msg.correctedTo', { value: tv(data.correction.classification.replace('_', ' ')), name: data.correction.corrected_by ?? tr('attendance:msg.anAdministrator'), reason: data.correction.reason })}</p>}
                            {data.status.flags.includes('missing_checkout') && <p className="mt-1 text-(--cms-warning)">{tr('attendance:AttendanceDetailDialog.noCheckOutWasRecorded')}</p>}
                        </div>
                    )}
                    <p className="text-xs text-(--cms-muted)">{data.notes}</p>
                </div>
            )}
        </Dialog>
    );
};

export default AttendanceDetailDialog;
