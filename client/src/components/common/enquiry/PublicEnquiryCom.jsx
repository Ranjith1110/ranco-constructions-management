import { useEffect, useState } from 'react';
import { FiCheckCircle } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { query, request } from '../apiClient';
import { newRequestKey } from '../leads/leadHooks';
import { SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { PROJECT_TYPES } from './enquiryConstants';

const EMPTY = { fullName: '', phone: '', email: '', companyName: '', location: '', projectType: '', estimatedBudget: '', requirements: '', website: '' };
const PHONE = /^\+?[0-9\s\-().]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(form) {
    const errors = {};
    if (!form.fullName.trim()) errors.fullName = 'Please enter your name';
    const phone = form.phone.trim();
    const digits = phone.replace(/\D/g, '');
    if (phone && (!PHONE.test(phone) || digits.length < 7 || digits.length > 15)) errors.phone = 'Enter 7 to 15 digits';
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = 'Enter a valid email address';
    if (!phone && !form.email.trim()) errors.phone = errors.phone ?? 'Please give a phone number or an email so we can reach you';
    if (!form.location.trim()) errors.location = 'Please tell us where the project is';
    if (form.estimatedBudget !== '' && (!Number.isFinite(Number(form.estimatedBudget)) || Number(form.estimatedBudget) < 0)) errors.estimatedBudget = 'Enter an amount of 0 or more';
    if (form.requirements.length > 5000) errors.requirements = 'Please keep this under 5000 characters';
    return errors;
}

// Public, customer-facing page: no sign-in, no dashboard shell, no internal data.
const PublicEnquiryCom = () => {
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
            setSubmitError(error.status === 403 ? 'This enquiry form is not accepting submissions right now.' : error.status === 429 ? 'You have sent several enquiries recently. Please try again later.' : error.status === 0 ? error.message : 'We could not send your enquiry. Please check the details and try again.');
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
                    <p className="text-[15px] font-bold leading-tight text-(--cms-ink)">Vasantha Construction Management</p>
                </div>
            </header>

            <main className="mx-auto max-w-3xl px-4 py-6 sm:py-10">
                {config && !config.enabled ? (
                    <section className="cms-panel flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
                        <h1 className="text-2xl font-bold text-(--cms-ink)">{config.valid ? 'Enquiries are closed for now' : 'This link is no longer active'}</h1>
                        <p className="max-w-md text-[14px] leading-relaxed text-(--cms-ink-2)">{config.valid ? 'We are not accepting online enquiries at the moment. Please contact us directly.' : 'Please ask us for the current enquiry link.'}</p>
                    </section>
                ) : done ? (
                    <section className="cms-panel flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
                        <FiCheckCircle size={40} className="text-(--cms-success)" aria-hidden="true" />
                        <h1 className="text-2xl font-bold text-(--cms-ink)">Thank you for your enquiry!</h1>
                        <p className="max-w-md text-[14px] leading-relaxed text-(--cms-ink-2)">We have received your construction project requirements. Our team will review your details and get in touch with you.</p>
                        <Button text="Submit another enquiry" variant="secondary" onClick={another} />
                    </section>
                ) : (
                    <>
                        <div className="mb-6">
                            <h1 className="text-2xl font-bold text-(--cms-ink) sm:text-3xl">{config?.heading || 'Let\u2019s Discuss Your Construction Project'}</h1>
                            <p className="mt-2 text-[14px] leading-relaxed text-(--cms-ink-2)">Tell us about your construction requirements. Our team will review your enquiry and contact you to discuss the next steps.</p>
                        </div>
                        <form onSubmit={submit} noValidate className="cms-panel flex flex-col gap-4 p-4 sm:p-6">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label="Full name" required placeholder="Your name" value={form.fullName} onChange={set('fullName')} error={errors.fullName} autoComplete="name" maxLength={150} />
                                <Input label="Company (Optional)" placeholder="Company or organisation" value={form.companyName} onChange={set('companyName')} autoComplete="organization" maxLength={150} />
                            </div>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label="Phone" type="tel" placeholder="+91 98765 43210" value={form.phone} onChange={set('phone')} error={errors.phone} autoComplete="tel" inputMode="tel" helperText={errors.phone ? undefined : 'Phone or email is required'} />
                                <Input label="Email" type="email" placeholder="you@example.com" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" inputMode="email" />
                            </div>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Input label="Project location" required placeholder="City or area" value={form.location} onChange={set('location')} error={errors.location} autoComplete="address-level2" maxLength={200} />
                                <SelectField label="Project type" value={form.projectType} onChange={(v) => setForm((c) => ({ ...c, projectType: v }))} placeholder="Select a type" options={PROJECT_TYPES.map((v) => ({ value: v, label: v }))} />
                            </div>
                            <Input label="Estimated Budget in ₹ (Optional)" type="number" min="0" step="any" inputMode="decimal" placeholder="e.g. 2500000" value={form.estimatedBudget} onChange={set('estimatedBudget')} error={errors.estimatedBudget} />
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="enquiry-requirements" className="text-xs font-semibold text-(--cms-ink-2)">Project requirements</label>
                                <textarea id="enquiry-requirements" rows={5} className={textareaClasses} placeholder="Describe what you would like to build" value={form.requirements} onChange={set('requirements')} maxLength={5000} aria-invalid={errors.requirements ? true : undefined} />
                                {errors.requirements && <p className="text-[12.5px] text-(--cms-danger)">{errors.requirements}</p>}
                            </div>

                            {/* Honeypot: hidden from people and assistive technology; automated form fillers tend to complete it. */}
                            <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                                <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} /></label>
                            </div>

                            {submitError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{submitError}</p>}

                            <p className="text-[12.5px] leading-relaxed text-(--cms-muted)">The details you share are used to respond to your enquiry.</p>
                            <div className="flex justify-end border-t border-(--cms-line) pt-4">
                                <Button text={busy ? 'Sending…' : 'Submit enquiry'} variant="primary" type="submit" disabled={busy} />
                            </div>
                        </form>
                    </>
                )}
            </main>
        </div>
    );
};

export default PublicEnquiryCom;
