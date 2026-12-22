import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { businessDate } from '../leads/leadFormat';
import { PAYMENT_MODES } from '../projects/projectConstants';
import { formatINR } from '../projects/projectFormat';
import { projectApi } from '../projects/projectApi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { textareaClasses } from '../projects/projectStyles';
import { Dialog, FormError, SelectField } from '../projects/projectUi';
import { assetApi } from './assetApi';
import { MAINTENANCE_NEXT, MAINTENANCE_STATUS, MAINTENANCE_TYPE, OWNERSHIP, RENTAL_UNIT } from './assetConstants';

const num = (text) => (String(text ?? '').trim() === '' ? null : Number(text));
const isNum = (text) => String(text ?? '').trim() === '' || (Number.isFinite(Number(text)) && Number(text) >= 0);
const Cancel = ({ onClose, busy }) => <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />;
const TextArea = ({ label, value, onChange, rows = 2, error }) => (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
        {label}
        <textarea rows={rows} className={textareaClasses} value={value} onChange={(e) => onChange(e.target.value)} maxLength={2000} />
        {error && <span className="text-[12.5px] font-normal text-(--cms-danger)">{error}</span>}
    </label>
);

export const AssetFormDialog = ({ editing, onClose, onSaved, notify }) => {
    const [v, setV] = useState(() => ({
        name: editing?.name ?? '', category: editing?.category ?? '', equipment_type: editing?.equipment_type ?? '', make: editing?.make ?? '', model: editing?.model ?? '',
        registration_no: editing?.registration_no ?? '', serial_no: editing?.serial_no ?? '', ownership: editing?.ownership ?? 'owned', purchase_date: editing?.purchase_date ?? '',
        purchase_value: editing?.purchase_value != null ? String(editing.purchase_value) : '', rental_rate: editing?.rental_rate != null ? String(editing.rental_rate) : '', rental_unit: editing?.rental_unit ?? 'hour',
        included_hours: editing?.included_hours != null ? String(editing.included_hours) : '', overtime_rate: editing?.overtime_rate != null ? String(editing.overtime_rate) : '', fuel_included: Boolean(editing?.fuel_included),
        hour_meter: editing ? String(editing.hour_meter) : '', current_location: editing?.current_location ?? '', notes: editing?.notes ?? '',
    }));
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const rented = v.ownership !== 'owned';
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.name.trim()) next.name = 'Enter the asset name';
        for (const key of ['purchase_value', 'rental_rate', 'included_hours', 'overtime_rate', 'hour_meter']) if (!isNum(v[key])) next[key] = 'Enter a number of zero or more';
        if (rented && !(num(v.rental_rate) > 0)) next.rental_rate = 'Enter the rental rate';
        if (num(v.included_hours) > 24) next.included_hours = 'At most 24 hours';
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            const body = { ...v, rental_rate: rented ? v.rental_rate : '', rental_unit: rented ? v.rental_unit : '', included_hours: rented ? v.included_hours : '', overtime_rate: rented ? v.overtime_rate : '', fuel_included: rented && v.fuel_included };
            if (editing) { await assetApi.update(editing.id, { ...body, version: editing.version }); notify('Asset updated'); } else { await assetApi.create(body); notify('Asset registered'); }
            onSaved();
        });
    };
    return (
        <Dialog id="asset-form-title" title={editing ? `Edit ${editing.asset_code}` : 'Add asset'} wide onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Saving…' : 'Save asset'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5"><Input label="Name" required placeholder="e.g. JCB 3DX Backhoe Loader" value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} error={errors.name} />{!editing && <p className="text-xs text-(--cms-muted)">The asset code (AST-0001, AST-0002, …) is generated when you save.</p>}</div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Category" value={v.category} onChange={(e) => set({ category: e.target.value })} maxLength={100} />
                    <Input label="Equipment type" value={v.equipment_type} onChange={(e) => set({ equipment_type: e.target.value })} maxLength={100} />
                    <Input label="Make" value={v.make} onChange={(e) => set({ make: e.target.value })} maxLength={100} />
                    <Input label="Model" value={v.model} onChange={(e) => set({ model: e.target.value })} maxLength={100} />
                    <Input label="Registration no." placeholder="e.g. TN 09 AB 1234" value={v.registration_no} onChange={(e) => set({ registration_no: e.target.value })} maxLength={60} />
                    <Input label="Serial no." value={v.serial_no} onChange={(e) => set({ serial_no: e.target.value })} maxLength={100} />
                    <SelectField label="Ownership" value={v.ownership} onChange={(ownership) => set({ ownership })} options={Object.entries(OWNERSHIP).map(([value, label]) => ({ value, label }))} />
                    <Input label="Hour meter" type="number" step="0.1" min="0" value={v.hour_meter} onChange={(e) => set({ hour_meter: e.target.value })} error={errors.hour_meter} />
                    <Input label="Purchase date" type="date" max={businessDate()} value={v.purchase_date} onChange={(e) => set({ purchase_date: e.target.value })} />
                    <Input label="Purchase value (₹)" type="number" step="0.01" min="0" value={v.purchase_value} onChange={(e) => set({ purchase_value: e.target.value })} error={errors.purchase_value} />
                </div>
                {rented && (
                    <fieldset className="flex flex-col gap-3 rounded-lg border border-(--cms-line) p-3">
                        <legend className="px-1 text-xs font-semibold text-(--cms-muted)">Rental terms</legend>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label="Rental rate (₹)" required type="number" step="0.01" min="0" value={v.rental_rate} onChange={(e) => set({ rental_rate: e.target.value })} error={errors.rental_rate} />
                            <SelectField label="Billing unit" value={v.rental_unit} onChange={(rental_unit) => set({ rental_unit })} options={Object.entries(RENTAL_UNIT).map(([value, label]) => ({ value, label }))} />
                            <Input label="Included hours per day" type="number" step="0.5" min="0" max="24" value={v.included_hours} onChange={(e) => set({ included_hours: e.target.value })} error={errors.included_hours} />
                            <Input label="Overtime rate (₹ per hour)" type="number" step="0.01" min="0" value={v.overtime_rate} onChange={(e) => set({ overtime_rate: e.target.value })} error={errors.overtime_rate} />
                        </div>
                        <label className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)"><input type="checkbox" checked={v.fuel_included} onChange={(e) => set({ fuel_included: e.target.checked })} /> Fuel is included in the rental rate</label>
                    </fieldset>
                )}
                <Input label="Current location" value={v.current_location} onChange={(e) => set({ current_location: e.target.value })} maxLength={200} />
                <TextArea label="Notes" value={v.notes} onChange={(notes) => set({ notes })} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const DeployDialog = ({ asset, fixedProjectId, onClose, onSaved, notify }) => {
    const { data: projects } = useResource((signal) => (fixedProjectId ? Promise.resolve(null) : projectApi.list({ limit: 100 }, signal)), [fixedProjectId]);
    const [v, setV] = useState({ project_id: fixedProjectId ? String(fixedProjectId) : '', deployed_on: businessDate(), expected_return: '', initial_meter: String(asset.hour_meter ?? 0), rental_rate: '' });
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const list = (projects?.projects ?? []).filter((p) => !['Completed', 'Cancelled'].includes(p.status));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.project_id) next.project_id = 'Choose a project';
        if (!v.deployed_on) next.deployed_on = 'Choose the deployment date';
        if (v.expected_return && v.expected_return < v.deployed_on) next.expected_return = 'Cannot be before the deployment date';
        if (!isNum(v.initial_meter)) next.initial_meter = 'Enter a valid meter reading';
        else if (Number(v.initial_meter) < Number(asset.hour_meter)) next.initial_meter = `Cannot be below the latest reading (${asset.hour_meter})`;
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await assetApi.deploy(asset.id, { project_id: Number(v.project_id), deployed_on: v.deployed_on, expected_return: v.expected_return, initial_meter: v.initial_meter, ...(v.rental_rate ? { rental_rate: v.rental_rate } : {}) }); notify('Asset deployed'); onSaved(); });
    };
    return (
        <Dialog id="asset-deploy-title" title={`Deploy ${asset.asset_code}`} onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Deploying…' : 'Deploy'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <p className="text-xs text-(--cms-muted)">{asset.name} · {OWNERSHIP[asset.ownership]}</p>
                {!fixedProjectId && <SelectField label="Project" required value={v.project_id} onChange={(project_id) => set({ project_id })} placeholder={projects ? 'Select project' : 'Loading…'} options={list.map((p) => ({ value: String(p.id), label: p.name }))} error={errors.project_id} />}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Deployment date" required type="date" value={v.deployed_on} onChange={(e) => set({ deployed_on: e.target.value })} error={errors.deployed_on} />
                    <Input label="Expected return" type="date" min={v.deployed_on} value={v.expected_return} onChange={(e) => set({ expected_return: e.target.value })} error={errors.expected_return} />
                    <Input label="Initial meter" type="number" step="0.1" min="0" value={v.initial_meter} onChange={(e) => set({ initial_meter: e.target.value })} error={errors.initial_meter} />
                    {asset.ownership !== 'owned' && <Input label="Rental rate for this project (₹)" type="number" step="0.01" min="0" placeholder={asset.rental_rate != null ? `Default ${asset.rental_rate}` : ''} value={v.rental_rate} onChange={(e) => set({ rental_rate: e.target.value })} />}
                </div>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const ReturnDialog = ({ asset, onClose, onSaved, notify }) => {
    const [v, setV] = useState({ returned_on: businessDate(), return_meter: '' });
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.returned_on) next.returned_on = 'Choose the return date';
        if (!isNum(v.return_meter)) next.return_meter = 'Enter a valid meter reading';
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await assetApi.giveBack(asset.id, v); notify('Asset returned'); onSaved(); });
    };
    return (
        <Dialog id="asset-return-title" title={`Return ${asset.asset_code}`} onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Returning…' : 'Return asset'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <p className="text-xs text-(--cms-muted)">Returning closes the deployment. Usage, maintenance and cost history stay with the project.</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Return date" required type="date" max={businessDate()} value={v.returned_on} onChange={(e) => setV((c) => ({ ...c, returned_on: e.target.value }))} error={errors.returned_on} />
                    <Input label="Return meter" type="number" step="0.1" min="0" value={v.return_meter} onChange={(e) => setV((c) => ({ ...c, return_meter: e.target.value }))} error={errors.return_meter} />
                </div>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

/** Shared by Assets -> Usage and Project -> Equipment. `equipment` = [{ asset_id, label, project_id, project_name }]. */
export const UsageFormDialog = ({ equipment, defaultAssetId, editing, onClose, onSaved, notify }) => {
    const [v, setV] = useState(() => ({
        asset_id: editing ? String(editing.asset_id) : String(defaultAssetId ?? (equipment.length === 1 ? equipment[0].asset_id : '')), phase_id: editing?.phase_id ? String(editing.phase_id) : '',
        usage_date: editing?.usage_date ?? businessDate(), operator_name: editing?.operator_name ?? '', meter_start: editing?.meter_start != null ? String(editing.meter_start) : '', meter_end: editing?.meter_end != null ? String(editing.meter_end) : '',
        hours_worked: editing ? String(editing.hours_worked) : '', idle_hours: editing ? String(editing.idle_hours) : '', breakdown_hours: editing ? String(editing.breakdown_hours) : '',
        fuel_litres: editing ? String(editing.fuel_litres) : '', fuel_cost: editing?.fuel_cost != null ? String(editing.fuel_cost) : '', variance_reason: editing?.variance_reason ?? '', remarks: editing?.remarks ?? '',
    }));
    const chosen = equipment.find((e) => String(e.asset_id) === v.asset_id);
    const projectId = editing?.project_id ?? chosen?.project_id;
    const { data: phases } = useResource((signal) => (projectId ? projectApi.phases(projectId, signal) : Promise.resolve(null)), [projectId]);
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const meterHours = v.meter_start !== '' && v.meter_end !== '' ? Math.round((Number(v.meter_end) - Number(v.meter_start)) * 100) / 100 : null;
    const worked = v.hours_worked === '' ? meterHours : Number(v.hours_worked);
    const needsReason = meterHours !== null && v.hours_worked !== '' && Math.abs(worked - meterHours) > 0.05;
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.asset_id) next.asset_id = 'Choose the equipment';
        if (!v.usage_date) next.usage_date = 'Choose the usage date';
        else if (v.usage_date > businessDate()) next.usage_date = 'Cannot be in the future';
        for (const k of ['meter_start', 'meter_end', 'hours_worked', 'idle_hours', 'breakdown_hours', 'fuel_litres', 'fuel_cost']) if (!isNum(v[k])) next[k] = 'Enter a number of zero or more';
        if ((v.meter_start === '') !== (v.meter_end === '')) next.meter_end = 'Enter both meter readings, or neither';
        else if (meterHours !== null && meterHours < 0) next.meter_end = 'Meter end cannot be less than meter start';
        if (v.hours_worked === '' && meterHours === null) next.hours_worked = 'Enter the hours worked, or both meter readings';
        if (needsReason && !v.variance_reason.trim()) next.variance_reason = `Hours worked (${worked}) differ from meter hours (${meterHours}). Enter a reason.`;
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            const body = { phase_id: v.phase_id || null, usage_date: v.usage_date, operator_name: v.operator_name, meter_start: v.meter_start, meter_end: v.meter_end, hours_worked: v.hours_worked, idle_hours: v.idle_hours, breakdown_hours: v.breakdown_hours, fuel_litres: v.fuel_litres, fuel_cost: v.fuel_cost, variance_reason: v.variance_reason, remarks: v.remarks };
            if (editing) { await assetApi.updateUsage(editing.id, { ...body, version: editing.version }); notify('Usage updated and resubmitted'); } else { await assetApi.logUsage({ ...body, asset_id: Number(v.asset_id), project_id: chosen.project_id }, key); notify('Usage submitted for approval'); }
            onSaved();
        });
    };
    return (
        <Dialog id="usage-form-title" title={editing ? 'Edit usage' : 'Log usage'} wide onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Submitting…' : editing ? 'Resubmit' : 'Submit usage'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <SelectField label="Equipment" required value={v.asset_id} onChange={(asset_id) => set({ asset_id, phase_id: '' })} disabled={Boolean(editing)} placeholder="Select…" options={equipment.map((e) => ({ value: String(e.asset_id), label: e.label }))} error={errors.asset_id} />
                    <div className="flex flex-col gap-1.5"><span className="text-xs font-semibold text-(--cms-ink-2)">Project</span><p className="cms-field-control text-[13px] text-(--cms-ink-2)">{editing?.project_name ?? chosen?.project_name ?? '—'}</p></div>
                    <SelectField label="Phase" value={v.phase_id} onChange={(phase_id) => set({ phase_id })} placeholder="No phase" options={(phases?.phases ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
                    <Input label="Date" required type="date" max={businessDate()} value={v.usage_date} onChange={(e) => set({ usage_date: e.target.value })} disabled={Boolean(editing)} error={errors.usage_date} />
                    <Input label="Operator name" placeholder="e.g. Ramesh" value={v.operator_name} onChange={(e) => set({ operator_name: e.target.value })} maxLength={150} />
                    <Input label="Meter start" type="number" step="0.1" min="0" placeholder="e.g. 1250.5" value={v.meter_start} onChange={(e) => set({ meter_start: e.target.value })} error={errors.meter_start} />
                    <Input label="Meter end" type="number" step="0.1" min="0" placeholder="e.g. 1258.5" value={v.meter_end} onChange={(e) => set({ meter_end: e.target.value })} error={errors.meter_end} />
                    <Input label="Hours worked" type="number" step="0.25" min="0" max="24" placeholder={meterHours !== null ? `Meter hours ${meterHours}` : 'e.g. 8'} value={v.hours_worked} onChange={(e) => set({ hours_worked: e.target.value })} error={errors.hours_worked} />
                    <Input label="Idle hours" type="number" step="0.25" min="0" max="24" value={v.idle_hours} onChange={(e) => set({ idle_hours: e.target.value })} error={errors.idle_hours} />
                    <Input label="Breakdown hours" type="number" step="0.25" min="0" max="24" value={v.breakdown_hours} onChange={(e) => set({ breakdown_hours: e.target.value })} error={errors.breakdown_hours} />
                    <Input label="Fuel (litres)" type="number" step="0.01" min="0" value={v.fuel_litres} onChange={(e) => set({ fuel_litres: e.target.value })} error={errors.fuel_litres} />
                    <Input label="Fuel cost (₹)" type="number" step="0.01" min="0" value={v.fuel_cost} onChange={(e) => set({ fuel_cost: e.target.value })} error={errors.fuel_cost} />
                </div>
                <p className="text-xs text-(--cms-muted)">Hours worked are the billable productive hours. Idle and breakdown hours are recorded separately and are not deducted from them.</p>
                {needsReason && <TextArea label="Reason for the difference between hours worked and meter hours" value={v.variance_reason} onChange={(variance_reason) => set({ variance_reason })} error={errors.variance_reason} />}
                <TextArea label="Remarks" value={v.remarks} onChange={(remarks) => set({ remarks })} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const ReasonDialog = ({ title, label, confirmText, onClose, onConfirm }) => {
    const [reason, setReason] = useState('');
    const [fieldError, setFieldError] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const submit = () => { if (!reason.trim()) { setFieldError(`${label} is required`); return; } run(() => onConfirm(reason)); };
    return (
        <Dialog id="reason-title" title={title} onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Saving…' : confirmText} variant="danger" onClick={submit} disabled={busy} /></>)}>
            <TextArea label={label} value={reason} onChange={setReason} rows={3} error={fieldError} />
            <FormError message={error} />
        </Dialog>
    );
};

export const MaintenanceFormDialog = ({ assets, usage, projectId, onClose, onSaved, notify }) => {
    const [v, setV] = useState({ asset_id: usage ? String(usage.asset_id) : '', maintenance_type: usage ? 'breakdown' : 'service', issue: usage?.remarks ?? '', maintenance_date: usage?.usage_date ?? businessDate(), service_provider: '', estimated_cost: '', meter_reading: '', status: 'scheduled' });
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!usage && !v.asset_id) next.asset_id = 'Choose the asset';
        if (!v.maintenance_date) next.maintenance_date = 'Choose the date';
        if (!isNum(v.estimated_cost)) next.estimated_cost = 'Enter a number of zero or more';
        if (!isNum(v.meter_reading)) next.meter_reading = 'Enter a number of zero or more';
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            await assetApi.createMaintenance({ ...v, asset_id: usage ? usage.asset_id : Number(v.asset_id), usage_id: usage?.id, project_id: projectId });
            notify(usage ? 'Maintenance linked to the breakdown' : 'Maintenance recorded');
            onSaved();
        });
    };
    return (
        <Dialog id="maint-form-title" title={usage ? `Breakdown maintenance · ${usage.asset_code}` : 'Add maintenance'} onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Saving…' : 'Save'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                {usage ? <p className="text-xs text-(--cms-muted)">Linked to the usage of {usage.usage_date} ({usage.breakdown_hours} breakdown hours). This does not create an expense.</p> : <SelectField label="Asset" required value={v.asset_id} onChange={(asset_id) => set({ asset_id })} placeholder="Select…" options={assets.map((a) => ({ value: String(a.id), label: `${a.name} (${a.asset_code})` }))} error={errors.asset_id} />}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {!usage && <SelectField label="Type" value={v.maintenance_type} onChange={(maintenance_type) => set({ maintenance_type })} options={Object.entries(MAINTENANCE_TYPE).map(([value, label]) => ({ value, label }))} />}
                    <Input label="Date" required type="date" value={v.maintenance_date} onChange={(e) => set({ maintenance_date: e.target.value })} error={errors.maintenance_date} />
                    <Input label="Service provider" value={v.service_provider} onChange={(e) => set({ service_provider: e.target.value })} maxLength={150} />
                    <Input label="Estimated cost (₹)" type="number" step="0.01" min="0" value={v.estimated_cost} onChange={(e) => set({ estimated_cost: e.target.value })} error={errors.estimated_cost} />
                    <Input label="Meter reading" type="number" step="0.1" min="0" value={v.meter_reading} onChange={(e) => set({ meter_reading: e.target.value })} error={errors.meter_reading} />
                    <SelectField label="Status" value={v.status} onChange={(status) => set({ status })} options={[{ value: 'scheduled', label: 'Scheduled' }, { value: 'in_progress', label: 'In progress' }]} />
                </div>
                <TextArea label="Reported issue" value={v.issue} onChange={(issue) => set({ issue })} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const MaintenanceStatusDialog = ({ record, onClose, onSaved, notify }) => {
    const options = MAINTENANCE_NEXT[record.status] ?? [];
    const [status, setStatus] = useState(options[0] ?? '');
    const [actual, setActual] = useState(record.actual_cost != null ? String(record.actual_cost) : '');
    const [error2, setError2] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const submit = (event) => {
        event?.preventDefault();
        if (status === 'completed' && (actual === '' || !isNum(actual))) { setError2('Enter the actual cost (0 if none)'); return; }
        setError2('');
        run(async () => { await assetApi.updateMaintenance(record.id, { status, ...(status === 'completed' ? { actual_cost: actual } : {}), version: record.version }); notify('Maintenance updated'); onSaved(); });
    };
    return (
        <Dialog id="maint-status-title" title="Update maintenance" onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Saving…' : 'Update'} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <SelectField label="New status" value={status} onChange={setStatus} options={options.map((value) => ({ value, label: MAINTENANCE_STATUS[value].label }))} />
                {status === 'completed' && <Input label="Actual cost (₹)" type="number" step="0.01" min="0" value={actual} onChange={(e) => setActual(e.target.value)} error={error2} />}
                {status === 'completed' && <p className="text-xs text-(--cms-muted)">The cost is calculated for the project but is not a payment until it is posted to Finance.</p>}
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const PostCostsDialog = ({ projectId, unposted, onClose, onSaved, notify }) => {
    const [v, setV] = useState({ paid_on: businessDate(), payment_mode: 'Bank Transfer', reference: '' });
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const submit = (event) => { event?.preventDefault(); run(async () => { await assetApi.postCosts(projectId, v, key); notify('Equipment cost posted to Finance'); onSaved(); }); };
    return (
        <Dialog id="post-costs-title" title="Post equipment cost to Finance" onClose={busy ? () => {} : onClose} footer={(<><Cancel onClose={onClose} busy={busy} /><Button text={busy ? 'Posting…' : `Post ${formatINR(unposted)}`} variant="primary" onClick={submit} disabled={busy} /></>)}>
            <form onSubmit={submit} className="flex flex-col gap-3">
                <p className="text-xs text-(--cms-muted)">Records the approved, unposted equipment and maintenance cost of this project as one payment in the project ledger. Each record can be posted only once.</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Payment date" type="date" max={businessDate()} value={v.paid_on} onChange={(e) => setV((c) => ({ ...c, paid_on: e.target.value }))} />
                    <SelectField label="Payment mode" value={v.payment_mode} onChange={(payment_mode) => setV((c) => ({ ...c, payment_mode }))} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label="Reference no." value={v.reference} onChange={(e) => setV((c) => ({ ...c, reference: e.target.value }))} maxLength={100} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};
