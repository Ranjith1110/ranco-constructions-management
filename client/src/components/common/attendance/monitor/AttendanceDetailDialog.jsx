import { Badge, Dialog, ErrorNotice } from '../../projects/projectUi';
import { useResource } from '../../projects/projectHooks';
import { toLabel } from '../../formatLabel';
import { attendanceApi } from '../attendanceApi';
import { LOCATION_LABEL, formatClock, formatDuration, longDate } from '../attendanceFormat';
import AttendanceMap from './AttendanceMap';

const FENCE_LABEL = {
    within: ['Within permitted location', 'success'], outside: ['Outside permitted location', 'warning'], not_required: ['Not required', 'neutral'],
    configuration_missing: ['Configuration missing', 'warning'], location_unavailable: ['Location unavailable', 'warning'],
    accuracy_insufficient: ['Accuracy insufficient', 'warning'], exception_approved: ['Exception approved', 'info'], historical: ['Historical information unavailable', 'neutral'],
};
const PART_LABEL = { name: 'Building or place', road: 'Street', locality: 'Locality', area: 'Area', city: 'City', district: 'District', state: 'State', postal_code: 'Postal code', country: 'Country' };
const roleText = (r) => r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const metres = (value) => (value === null || value === undefined ? '—' : value >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${Math.round(value)} m`);

const Row = ({ label, children, wide }) => <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}><dt className="text-xs font-semibold text-(--cms-muted)">{label}</dt><dd className="m-0 mt-0.5 break-words text-[13px] font-medium text-(--cms-ink)">{children}</dd></div>;

const Address = ({ event }) => {
    if (!event.location_recorded) return 'Location not recorded';
    const geo = event.geocode;
    if (geo?.status !== 'resolved') {
        return <>{event.address && <span className="block">{event.address} (saved place)</span>}<span className="text-(--cms-muted)">Address unavailable — location coordinates recorded.</span></>;
    }
    const parts = Object.entries(PART_LABEL).filter(([key]) => geo.components?.[key]);
    return (
        <>
            {event.address && <span className="block">{event.address} (saved place)</span>}
            <span className="block">{geo.address}</span>
            <span className="block text-xs text-(--cms-muted)">Estimated from GPS · © OpenStreetMap contributors</span>
            {parts.length > 0 && (
                <details className="mt-1 text-xs"><summary className="cursor-pointer text-(--cms-muted)">Address parts</summary>
                    <ul className="m-0 mt-1 list-none p-0">{parts.map(([key, label]) => <li key={key}><span className="text-(--cms-muted)">{label}:</span> {geo.components[key]}</li>)}</ul>
                </details>
            )}
        </>
    );
};

const Device = ({ device }) => {
    if (!device) return 'Device information not recorded.';
    const lines = [['Type', device.type], ['System', [device.os, device.os_version].filter(Boolean).join(' ')], ['Browser', [device.browser, device.browser_version].filter(Boolean).join(' ')], ['Model', device.model]].filter(([, value]) => value);
    return <>{lines.map(([label, value]) => <span key={label} className="block">{label}: {value}</span>)}<span className="block text-xs text-(--cms-muted)">Reported by the browser</span></>;
};

const Block = ({ title, event, tz }) => {
    const fence = event?.fence;
    const [fenceText, fenceTone] = FENCE_LABEL[fence?.result ?? 'historical'];
    return (
        <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-(--cms-line) p-3" aria-label={title}>
            <h3 className="text-sm font-bold text-(--cms-ink)">{title} details</h3>
            {!event ? <p className="text-[13px] text-(--cms-muted)">{title === 'Check-out' ? 'Not checked out.' : 'No check-in.'}</p> : (
                <>
                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Row label="Time">{formatClock(event.at, tz)}</Row>
                        <Row label="Reading taken">{event.captured_at ? `${formatClock(event.captured_at, tz)} (device clock)` : 'Not recorded'}</Row>
                        <Row label="Address" wide><Address event={event} /></Row>
                        {event.location_recorded && <Row label="Coordinates"><span className="tabular-nums">{event.latitude.toFixed(6)}, {event.longitude.toFixed(6)}</span></Row>}
                        {event.location_recorded && <Row label="GPS accuracy">{event.accuracy_m === null || event.accuracy_m === undefined ? 'Not reported' : `about ${Math.round(event.accuracy_m)} m`}</Row>}
                        <Row label="Device" wide><Device device={event.device} /></Row>
                        <Row label="Geofence status" wide><Badge tone={fenceTone}>{fenceText}</Badge></Row>
                        {fence && <Row label="Expected location">{fence.expected?.name ?? 'None saved'}</Row>}
                        {fence?.expected && <Row label="Distance / allowed radius">{metres(fence.distance_m)} / {metres(fence.radius_m)}</Row>}
                        {event.location_type && <Row label="Recorded as">{LOCATION_LABEL[event.location_type]}</Row>}
                    </dl>
                    {event.location_recorded && <AttendanceMap title={`${title} location`} latitude={event.latitude} longitude={event.longitude} accuracy={event.accuracy_m} expected={fence?.expected} radius={fence?.radius_m} />}
                </>
            )}
        </section>
    );
};

/** One person's day (their own when no userId is given). Check-in and check-out are separate; there is no movement history to show. */
const AttendanceDetailDialog = ({ userId, date, onClose }) => {
    const { data, error, reload } = useResource((signal) => (userId ? attendanceApi.monitorDetail(userId, date, signal) : attendanceApi.myDay(date, signal)), [userId, date]);
    return (
        <Dialog id="attendance-detail" title="Attendance details" wide="xl" onClose={onClose} footer={<button type="button" className="cms-button" data-variant="secondary" onClick={onClose}>Close</button>}>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : (
                <div className="flex flex-col gap-3">
                    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Row label="Employee">{data.employee.name}</Row>
                        <Row label="Role">{toLabel(roleText(data.employee.role))}</Row>
                        <Row label="Project">{data.employee.project_name ?? '—'}</Row>
                        <Row label="Date">{longDate(data.date)}</Row>
                        <Row label="Status"><Badge tone={data.status.state === 'working' ? 'success' : data.status.state === 'missing_checkout' ? 'warning' : 'neutral'}>{data.status.label}</Badge></Row>
                        <Row label="Total time">{data.duration_seconds === null ? (data.check_in && !data.check_out ? 'In progress or no check-out' : '—') : formatDuration(data.duration_seconds)}</Row>
                    </dl>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <Block title="Check-in" event={data.check_in} tz={data.timezone} />
                        <Block title="Check-out" event={data.check_out} tz={data.timezone} />
                    </div>
                    {(data.exception || data.correction || data.status.flags.length > 0) && (
                        <div className="rounded-lg border border-(--cms-line) p-3 text-[13px] text-(--cms-ink-2)">
                            <h3 className="text-sm font-bold text-(--cms-ink)">Exceptions and remarks</h3>
                            {data.exception && <p className="mt-1">Approved site visit: {data.exception.purpose} ({data.exception.location_text}).</p>}
                            {data.correction && <p className="mt-1">Corrected to {data.correction.classification.replace('_', ' ')} by {data.correction.corrected_by ?? 'an administrator'}: {data.correction.reason}</p>}
                            {data.status.flags.includes('missing_checkout') && <p className="mt-1 text-(--cms-warning)">No check-out was recorded.</p>}
                        </div>
                    )}
                    <p className="text-xs text-(--cms-muted)">{data.notes}</p>
                </div>
            )}
        </Dialog>
    );
};

export default AttendanceDetailDialog;
