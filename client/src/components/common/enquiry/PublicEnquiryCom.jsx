import { useEffect, useState } from 'react';
import { FiCheckCircle } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { query, request } from '../apiClient';
import { newRequestKey } from '../leads/leadHooks';
import { SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { PROJECT_TYPES } from './enquiryConstants';
import { tr, useLanguage } from '../../../i18n';

const EMPTY = { fullName: '', phone: '', email: '', companyName: '', location: '', projectType: '', estimatedBudget: '', requirements: '', website: '' };
const PHONE = /^\+?[0-9\s\-().]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(form) {
    const errors = {};
    if (!form.fullName.trim()) errors.fullName = tr('enquiry:PublicEnquiryCom.pleaseEnterYourName');
    const phone = form.phone.trim();
    const digits = phone.replace(/\D/g, '');
    if (phone && (!PHONE.test(phone) || digits.length < 7 || digits.length > 15)) errors.phone = tr('common:shared.enter7To15Digits');
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = tr('common:shared.enterAValidEmailAddress');
    if (!phone && !form.email.trim()) errors.phone = errors.phone ?? tr('enquiry:PublicEnquiryCom.pleaseGiveAPhoneNumber');
    if (!form.location.trim()) errors.location = tr('enquiry:PublicEnquiryCom.pleaseTellUsWhereThe');
    if (form.estimatedBudget !== '' && (!Number.isFinite(Number(form.estimatedBudget)) || Number(form.estimatedBudget) < 0)) errors.estimatedBudget = tr('enquiry:PublicEnquiryCom.enterAnAmountOf0');
    if (form.requirements.length > 5000) errors.requirements = tr('enquiry:PublicEnquiryCom.pleaseKeepThisUnder5000');
    return errors;
}

// Public, customer-facing page: no sign-in, no dashboard shell, no internal data.
const PublicEnquiryCom = () => {
    useLanguage();
    const [form, setForm] = useState(EMPTY);
    const [errors, setErrors] = useState({});
    const [submitError, setSubmitError] = useState('');
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    const [requestKey, setRequestKey] = useState(newRequestKey);
    // The form's heading and on/off state come from the server; the secret link key (if any) is part of the page address.
    const linkKey = new URLSearchParams(window.location.search).get('k') ?? undefined;
    const [config, setConfig] = useState(null);
    useEffect(() => {
        const controller = new AbortController();
        request(`/public/enquiries/config${query({ k: linkKey })}`, { signal: controller.signal })
            .then(setConfig)
            .catch((error) => { if (error.name !== 'AbortError') setConfig({ valid: true, enabled: true, heading: null }); });
        return () => controller.abort();
    }, [linkKey]);

    const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

    const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const found = validate(form);
        setErrors(found);
        if (Object.keys(found).length) return;
        setBusy(true);
        setSubmitError('');
        const text = (value) => (value.trim() === '' ? undefined : value.trim());
        try {
            await request(`/public/enquiries${query({ k: linkKey })}`, {
                method: 'POST',
                headers: { 'Idempotency-Key': requestKey },
                body: {
                    fullName: form.fullName.trim(), phone: text(form.phone), email: text(form.email), companyName: text(form.companyName),
                    location: text(form.location), projectType: text(form.projectType), requirements: text(form.requirements),
                    estimatedBudget: form.estimatedBudget === '' ? undefined : Number(form.estimatedBudget), website: form.website,
                },
            });
            setDone(true);
        } catch (error) {
            setSubmitError(error.status === 403 ? tr('enquiry:PublicEnquiryCom.thisEnquiryFormIsNot') : error.status === 429 ? tr('enquiry:PublicEnquiryCom.youHaveSentSeveralEnquiries') : error.status === 0 ? error.message : tr('enquiry:PublicEnquiryCom.weCouldNotSendYour'));
        } finally {
            setBusy(false);
        }
    };

    const another = () => {
        setForm(EMPTY);
        setErrors({});
        setDone(false);
        setRequestKey(newRequestKey());
    };

    return (
        <div className="min-h-screen bg-(--cms-canvas) text-(--cms-ink)">
            <header className="border-b border-(--cms-line) bg-(--cms-surface)">
                <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-4">
                    <img src="/logo.png" alt="" className="h-10 w-10 shrink-0 object-contain" />
                    <p className="text-[15px] font-bold leading-tight text-(--cms-ink)">{tr('enquiry:PublicEnquiryCom.rancoConstructionManagement')}</p>
                </div>
            </header>

            <main className="mx-auto max-w-3xl px-4 py-6 sm:py-10">
                {config && !config.enabled ? (
                    <section className="cms-panel flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
                        <h1 className="text-2xl font-bold text-(--cms-ink)">{config.valid ? tr('enquiry:PublicEnquiryCom.enquiriesAreClosedForNow') : tr('enquiry:PublicEnquiryCom.thisLinkIsNoLonger')}</h1>
                        <p className="max-w-md text-[14px] leading-relaxed text-(--cms-ink-2)">{config.valid ? tr('enquiry:PublicEnquiryCom.weAreNotAcceptingOnline') : tr('enquiry:PublicEnquiryCom.pleaseAskUsForThe')}</p>
                    </section>
                ) : done ? (
                    <section className="cms-panel flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
                        <FiCheckCircle size={40} className="text-(--cms-success)" aria-hidden="true" />
                        <h1 className="text-2xl font-bold text-(--cms-ink)">{tr('enquiry:PublicEnquiryCom.thankYouForYourEnquiry')}</h1>
                        <p className="max-w-md text-[14px] leading-relaxed text-(--cms-ink-2)">{tr('enquiry:PublicEnquiryCom.weHaveReceivedYourConstruction')}</p>
                        <Button text={tr('enquiry:PublicEnquiryCom.submitAnotherEnquiry')} variant="secondary" onClick={another} />
                    </section>
                ) : (
                    <>
                        <div className="mb-6">
                            <h1 className="text-2xl font-bold text-(--cms-ink) sm:text-3xl">{config?.heading || tr('enquiry:PublicEnquiryCom.letsDiscussYourConstructionProject')}</h1>
                            <p className="mt-2 text-[14px] leading-relaxed text-(--cms-ink-2)">{tr('enquiry:PublicEnquiryCom.tellUsAboutYourConstruction')}</p>
                        </div>
                        <form onSubmit={submit} noValidate className="cms-panel flex flex-col gap-4 p-4 sm:p-6">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label={tr('common:shared.fullName')} required placeholder={tr('enquiry:PublicEnquiryCom.yourName')} value={form.fullName} onChange={set('fullName')} error={errors.fullName} autoComplete="name" maxLength={150} />
                                <Input label={tr('enquiry:PublicEnquiryCom.companyOptional')} placeholder={tr('enquiry:PublicEnquiryCom.companyOrOrganisation')} value={form.companyName} onChange={set('companyName')} autoComplete="organization" maxLength={150} />
                            </div>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label={tr('common:shared.phone')} type="tel" placeholder="+91 98765 43210" value={form.phone} onChange={set('phone')} error={errors.phone} autoComplete="tel" inputMode="tel" helperText={errors.phone ? undefined : tr('common:more.tb69496c1')} />
                                <Input label={tr('common:shared.email')} type="email" placeholder="you@example.com" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" inputMode="email" />
                            </div>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label={tr('enquiry:PublicEnquiryCom.projectLocation')} required placeholder={tr('enquiry:PublicEnquiryCom.cityOrArea')} value={form.location} onChange={set('location')} error={errors.location} autoComplete="address-level2" maxLength={200} />
                                <SelectField label={tr('common:shared.projectType')} value={form.projectType} onChange={(v) => setForm((c) => ({ ...c, projectType: v }))} placeholder={tr('enquiry:PublicEnquiryCom.selectAType')} options={PROJECT_TYPES.map((v) => ({ value: v, label: v }))} />
                            </div>
                            <Input label={tr('enquiry:PublicEnquiryCom.estimatedBudgetInOptional')} type="number" min="0" step="any" inputMode="decimal" placeholder="e.g. 2500000" value={form.estimatedBudget} onChange={set('estimatedBudget')} error={errors.estimatedBudget} />
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="enquiry-requirements" className="text-xs font-semibold text-(--cms-ink-2)">{tr('enquiry:PublicEnquiryCom.projectRequirements')}</label>
                                <textarea id="enquiry-requirements" rows={5} className={textareaClasses} placeholder={tr('enquiry:PublicEnquiryCom.describeWhatYouWouldLike')} value={form.requirements} onChange={set('requirements')} maxLength={5000} aria-invalid={errors.requirements ? true : undefined} />
                                {errors.requirements && <p className="text-[12.5px] text-(--cms-danger)">{errors.requirements}</p>}
                            </div>

                            {/* Honeypot: hidden from people and assistive technology; automated form fillers tend to complete it. */}
                            <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                                <label>{tr('enquiry:PublicEnquiryCom.website')}<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} /></label>
                            </div>

                            {submitError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{submitError}</p>}

                            <p className="text-[12.5px] leading-relaxed text-(--cms-muted)">{tr('enquiry:PublicEnquiryCom.theDetailsYouShareAre')}</p>
                            <div className="flex justify-end border-t border-(--cms-line) pt-4">
                                <Button text={busy ? tr('common:shared.sending') : tr('enquiry:PublicEnquiryCom.submitEnquiry')} variant="primary" type="submit" disabled={busy} />
                            </div>
                        </form>
                    </>
                )}
            </main>
        </div>
    );
};

export default PublicEnquiryCom;
