import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft, FiChevronDown } from 'react-icons/fi';
import Input from '../Input';
import Button from '../Button';
import { PersonaInline, PersonaSuffix } from '../RolePersona';
import { useExit, useRole, useRolePath } from '../roleContext';
import { leadApi } from './leadApi';
import { PRIORITIES, SOURCES } from './leadConstants';
import { fromInputParts } from './leadFormat';
import { newRequestKey } from './leadHooks';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Reusable styling for <select> elements to perfectly match the design system
const selectClasses = "w-full appearance-none bg-transparent text-[13px] font-medium text-(--cms-ink-2) outline-none cursor-pointer";
const selectContainerClasses = "cms-field-control group relative pe-8";

const EMPTY = { name: '', phone: '', email: '', company: '', location: '', project_type: '', budget: '', source: 'Walk-in', priority: 'Medium', owner_id: '', requirement: '', follow_date: '', follow_time: '' };

const PHONE = /^\+?[0-9\s\-().]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same rules the server applies; the server stays the authority.
function validate(form, editing) {
    const errors = {};
    if (!form.name.trim()) errors.name = tr('common:shared.nameIsRequired');
    const phone = form.phone.trim();
    const digits = phone.replace(/\D/g, '');
    if (phone && (!PHONE.test(phone) || digits.length < 7 || digits.length > 15)) errors.phone = tr('common:shared.enter7To15Digits');
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = tr('common:shared.enterAValidEmailAddress');
    if (!phone && !form.email.trim()) errors.phone = errors.phone ?? tr('leads:AddLeadsCom.phoneOrEmailIsRequired');
    if (form.budget !== '' && (!Number.isFinite(Number(form.budget)) || Number(form.budget) < 0)) errors.budget = tr('leads:AddLeadsCom.enterAnAmountOf0');
    if (!editing && form.follow_time && !form.follow_date) errors.follow_date = tr('leads:AddLeadsCom.chooseADateForThe');
    return errors;
}

const toForm = (lead) => ({
    name: lead.name ?? '', phone: lead.phone ?? '', email: lead.email ?? '', company: lead.company ?? '', location: lead.location ?? '',
    project_type: lead.project_type ?? '', budget: lead.budget ? String(lead.budget) : '', source: lead.source, priority: lead.priority,
    owner_id: lead.owner_id ? String(lead.owner_id) : '', requirement: lead.requirement ?? '', follow_date: '', follow_time: '',
});

const AddLeadsCom = () => {
    useLanguage();
    const { id } = useParams();
    const editing = Boolean(id);
    const exit = useExit();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { persona } = useRole();

    const [form, setForm] = useState(EMPTY);
    const [version, setVersion] = useState(null);
    const [owners, setOwners] = useState([]);
    const [sources, setSources] = useState(SOURCES);
    const [errors, setErrors] = useState({});
    const [submitError, setSubmitError] = useState('');
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(editing);
    const [loadError, setLoadError] = useState('');
    const [requestKey] = useState(newRequestKey);
    const [reloadTick, setReloadTick] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        leadApi.options(controller.signal).then((options) => { setOwners(options.owners); setSources(options.sources); }).catch(() => {});
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (!id) return undefined;
        const controller = new AbortController();
        (async () => {
            try {
                const { lead } = await leadApi.get(id, controller.signal);
                setForm(toForm(lead));
                setVersion(lead.version);
                setLoadError('');
            } catch (failure) {
                if (failure.name !== 'AbortError') setLoadError(failure.status === 404 ? tr('leads:AddLeadsCom.thisLeadNoLongerExists') : failure.message);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        })();
        return () => controller.abort();
    }, [id, reloadTick]);

    const set = (field) => (event) => {
        setForm((current) => ({ ...current, [field]: event.target.value }));
        setErrors((current) => ({ ...current, [field]: undefined }));
    };

    const submit = async () => {
        if (busy) return;
        const found = validate(form, editing);
        setErrors(found);
        if (Object.values(found).some(Boolean)) return;

        const payload = {
            name: form.name.trim(), phone: form.phone.trim() || null, email: form.email.trim() || null, company: form.company.trim() || null,
            location: form.location.trim() || null, project_type: form.project_type.trim() || null, budget: form.budget === '' ? 0 : Number(form.budget),
            source: form.source, priority: form.priority, owner_id: form.owner_id ? Number(form.owner_id) : null, requirement: form.requirement.trim() || null,
        };
        setBusy(true);
        setSubmitError('');
        try {
            if (editing) {
                await leadApi.update(id, { ...payload, version });
                navigate(rolePath(`/leads/${id}`), { state: { notice: 'Lead updated.' } });
            } else {
                if (form.follow_date) payload.next_follow_up_at = fromInputParts(form.follow_date, form.follow_time);
                const { lead, possible_duplicates: duplicates } = await leadApi.create(payload, requestKey);
                navigate(rolePath(`/leads/${lead.id}`), { state: { notice: 'Lead added.', duplicates } });
            }
        } catch (failure) {
            setSubmitError(failure.message); // the entered values stay in the form
            setBusy(false);
        }
    };

    const ownerValue = owners.some((owner) => String(owner.id) === form.owner_id) || !form.owner_id ? form.owner_id : '';

    if (loading || loadError) {
        return (
            <div className="cms-page flex w-full flex-col">
                <div className="cms-panel flex flex-col items-center gap-3 py-10 text-center" role={loadError ? 'alert' : undefined}>
                    <p className={`text-[13px] font-medium ${loadError ? 'text-(--cms-danger)' : 'text-(--cms-muted)'}`}>{loadError || tr('leads:AddLeadsCom.loadingLead')}</p>
                    {loadError && <Button text={tr('leads:AddLeadsCom.backToLeads')} variant="secondary" onClick={() => exit('/leads')} />}
                </div>
            </div>
        );
    }

    return (
        <div className="cms-page flex w-full flex-col">

            {/* 1. HEADER */}
            <div className="cms-feature-header flex flex-col gap-2">
                <button
                    onClick={() => exit('/leads')}
                    className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text) transition-colors"
                >
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('leads:AddLeadsCom.backToLeads')}
                </button>
                {persona && (
                    <p className="text-xs font-semibold text-(--cms-muted)">
                        {tr('leads:AddLeadsCom.salesPipeline')}<PersonaSuffix />
                    </p>
                )}
                <h1 className="text-(--cms-ink)">
                    {editing ? tr('leads:AddLeadsCom.editLead') : tr('leads:AddLeadsCom.newLead')}
                </h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">
                    {editing ? tr('leads:AddLeadsCom.updateTheLeadDetailsIts') : tr('leads:AddLeadsCom.captureANewEnquiryPhone')}<PersonaInline />
                </p>
            </div>

            {/* 2. MAIN FORM CONTAINER */}
            <form className="cms-form-panel cms-panel flex flex-col gap-4 p-4 sm:p-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>

                {submitError && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">
                        <span>{submitError}</span>
                        {editing && /changed by someone else/i.test(submitError) && <button type="button" className="font-semibold underline" onClick={() => { setLoading(true); setSubmitError(''); setReloadTick((t) => t + 1); }}>{tr('leads:AddLeadsCom.reloadLead')}</button>}
                    </div>
                )}

                <div className="flex flex-col gap-4">

                    <Input label={tr('common:shared.name')} required placeholder={tr('leads:AddLeadsCom.enterName')} value={form.name} onChange={set('name')} error={errors.name} maxLength={150} />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('common:shared.phone')} type="tel" placeholder={tr('leads:AddLeadsCom.enterPhoneNumber')} value={form.phone} onChange={set('phone')} error={errors.phone} />
                        <Input label={tr('common:shared.email')} type="email" placeholder={tr('leads:AddLeadsCom.enterEmailAddress')} value={form.email} onChange={set('email')} error={errors.email} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('common:shared.company')} placeholder={tr('leads:AddLeadsCom.enterCompanyName')} value={form.company} onChange={set('company')} />
                        <Input label={tr('leads:AddLeadsCom.locationSite')} placeholder={tr('leads:AddLeadsCom.enterLocation')} value={form.location} onChange={set('location')} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('common:shared.projectType')} placeholder={tr('leads:AddLeadsCom.eGVillaCommercial')} value={form.project_type} onChange={set('project_type')} />
                        <Input label={tr('leads:AddLeadsCom.budget')} type="number" min="0" step="any" placeholder="0" value={form.budget} onChange={set('budget')} error={errors.budget} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        {/* Source Dropdown */}
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="lead-source" className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.source')}</label>
                            <div className={selectContainerClasses}>
                                <select id="lead-source" className={selectClasses} value={form.source} onChange={set('source')}>
                                    {sources.map((item) => <option key={item} value={item}>{tv(item)}</option>)}
                                </select>
                                <FiChevronDown size={16} className="pointer-events-none absolute end-3 text-(--cms-muted)" />
                            </div>
                        </div>

                        {/* Priority Dropdown */}
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="lead-priority" className="text-xs font-semibold text-(--cms-ink-2)">{tr('leads:AddLeadsCom.priority')}</label>
                            <div className={selectContainerClasses}>
                                <select id="lead-priority" className={selectClasses} value={form.priority} onChange={set('priority')}>
                                    {PRIORITIES.map((item) => <option key={item} value={item}>{tv(item)}</option>)}
                                </select>
                                <FiChevronDown size={16} className="pointer-events-none absolute end-3 text-(--cms-muted)" />
                            </div>
                        </div>

                        {/* Assigned To Dropdown */}
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="lead-owner" className="text-xs font-semibold text-(--cms-ink-2)">{tr('leads:AddLeadsCom.assignedTo')}</label>
                            <div className={selectContainerClasses}>
                                <select id="lead-owner" className={selectClasses} value={ownerValue} onChange={set('owner_id')}>
                                    <option value="">{tr('common:shared.unassigned')}</option>
                                    {owners.filter((owner) => owner.active !== false || String(owner.id) === form.owner_id).map((owner) => <option key={owner.id} value={owner.id}>{owner.deleted ? `${owner.name} (deleted)` : owner.active === false ? `${owner.name} (inactive)` : owner.name}</option>)}
                                </select>
                                <FiChevronDown size={16} className="pointer-events-none absolute end-3 text-(--cms-muted)" />
                            </div>
                        </div>
                    </div>

                    {!editing && (
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('leads:AddLeadsCom.nextFollowUp')} type="date" value={form.follow_date} onChange={set('follow_date')} error={errors.follow_date} />
                            <Input label={tr('leads:AddLeadsCom.followUpTime')} type="time" value={form.follow_time} onChange={set('follow_time')} helperText={tr('common:more.t179dae13')} />
                        </div>
                    )}

                    {/* Requirement Textarea */}
                    <div className="flex flex-col gap-1.5 mt-2">
                        <label htmlFor="lead-requirement" className="text-xs font-semibold text-(--cms-ink-2)">{tr('leads:AddLeadsCom.requirement')}</label>
                        <textarea
                            id="lead-requirement"
                            rows="4"
                            maxLength={5000}
                            value={form.requirement}
                            onChange={set('requirement')}
                            placeholder={tr('leads:AddLeadsCom.addSpecificRequirementsOrNotes')}
                            className="cms-panel w-full resize-none px-3 py-3 text-[13px] font-medium text-(--cms-ink-2) transition-all duration-200 hover:border-(--cms-line-strong) focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:placeholder:text-(--cms-muted) dark:focus:border-primary"
                        ></textarea>
                    </div>
                </div>

                {/* Footer Buttons */}
                <div className="mt-4 flex justify-end gap-3 border-t border-(--cms-line) pt-6">
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => exit('/leads')} disabled={busy} />
                    <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('leads:AddLeadsCom.saveLead')} type="submit" variant="primary" disabled={busy} />
                </div>

            </form>
        </div>
    );
};

export default AddLeadsCom;
