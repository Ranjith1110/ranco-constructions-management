import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft, FiRefreshCw } from 'react-icons/fi';
import Button from '../common/Button';
import Input from '../common/Input';
import PasswordField from '../common/auth/PasswordField';
import { passwordIssue, temporaryPassword } from './passwords';
import { adminApi, companyApi } from './superAdminApi';
import { tr, useLanguage } from '../../i18n';

const EMPTY = { name: '', email: '', phone: '', status: 'active', designation: '', department: '', employee_id: '', joining_date: '', password: '', company_id: '' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Create and edit an administrator. The role is fixed by the server and is not part of the form.
const AdminFormCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const { id } = useParams();
    const editing = Boolean(id);
    const [form, setForm] = useState(EMPTY);
    const [version, setVersion] = useState(null);
    const [errors, setErrors] = useState({});
    const [failure, setFailure] = useState('');
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(editing);
    const back = () => navigate('/super-admin');
    const [companies, setCompanies] = useState([]);

    useEffect(() => {
        const controller = new AbortController();
        companyApi.list(controller.signal)
            .then((data) => setCompanies(data.companies))
            .catch((e) => { if (e.name !== 'AbortError') setFailure(e.message); });
        return () => controller.abort();
    }, []);
    const chosen = companies.find((c) => String(c.id) === String(form.company_id));

    useEffect(() => {
        if (!editing) return undefined;
        const controller = new AbortController();
        adminApi.get(id, controller.signal)
            .then(({ user }) => {
                setVersion(user.version);
                setForm({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, user[k] ?? ''])), joining_date: user.joining_date ? String(user.joining_date).slice(0, 10) : '', password: '' });
            })
            .catch((e) => { if (e.name !== 'AbortError') setFailure(e.message); })
            .finally(() => setLoading(false));
        return () => controller.abort();
    }, [editing, id]);

    const set = (field) => (event) => {
        setForm((c) => ({ ...c, [field]: event.target.value }));
        setErrors((c) => ({ ...c, [field]: undefined }));
    };

    const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const found = {};
        if (!form.company_id) found.company_id = tr('superAdmin:AdminFormCom.chooseTheCompanyThisAdministrator');
        if (!form.name.trim()) found.name = tr('common:shared.nameIsRequired');
        if (!EMAIL.test(form.email.trim())) found.email = tr('common:shared.enterAValidEmailAddress');
        if (form.phone && !/^\+?[0-9\s\-().]{7,30}$/.test(form.phone)) found.phone = tr('superAdmin:AdminFormCom.enterAValidMobileNumber');
        if (!editing && passwordIssue(form.password)) found.password = passwordIssue(form.password);
        setErrors(found);
        setFailure('');
        if (Object.keys(found).length) return;

        const body = {
            name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || null,
            designation: form.designation.trim() || null, department: form.department.trim() || null,
            employee_id: form.employee_id.trim() || null, joining_date: form.joining_date || null,
            company_id: Number(form.company_id),
        };
        setBusy(true);
        try {
            if (editing) await adminApi.update(id, { ...body, version });
            else await adminApi.create({ ...body, status: form.status, password: form.password });
            navigate('/super-admin', { replace: true });
        } catch (error) {
            setFailure(error.message);
            if (error.code === 'EMAIL_EXISTS') setErrors({ email: error.message });
            setBusy(false);
        }
    };

    return (
        <div className="cms-page flex w-full flex-col gap-4">
            <div className="cms-feature-header flex flex-col gap-2">
                <button type="button" onClick={back} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text)">
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('superAdmin:AdminFormCom.backToAdministrators')}
                </button>
                <h1 className="text-(--cms-ink)">{editing ? tr('superAdmin:AdminFormCom.editAdmin') : tr('superAdmin:AdminFormCom.newAdmin')}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">
                    {editing ? tr('superAdmin:AdminFormCom.updateProfileDetailsStatusAnd') : tr('superAdmin:AdminFormCom.theAccountSignsInWith')}
                </p>
            </div>

            <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4">
                {failure && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{failure}</p>}
                {loading ? <p className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                    <>
                        <label className="cms-field">
                            <span className="cms-field-label">{tr('common:shared.company')}<span className="cms-required ms-0.5" aria-hidden="true">*</span></span>
                            <span className="cms-field-control" data-invalid={Boolean(errors.company_id)}>
                                <select className="w-full bg-transparent text-[13px] outline-none" value={form.company_id} onChange={set('company_id')} aria-label={tr('common:shared.company')} required>
                                    <option value="">{tr('superAdmin:AdminFormCom.chooseACompany')}</option>
                                    {companies.map((c) => <option key={c.id} value={c.id} disabled={c.status !== 'active'}>{c.name}</option>)}
                                </select>
                            </span>
                            <span className={`text-xs ${errors.company_id ? 'text-(--cms-danger)' : 'text-(--cms-muted)'}`} role={errors.company_id ? 'alert' : undefined}>
                                {errors.company_id ?? (chosen && !chosen.data_access ? tr('superAdmin:AdminFormCom.thisCompanyHasNoAccess') : tr('superAdmin:AdminFormCom.companiesAreAddedOnThe'))}
                            </span>
                        </label>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('common:shared.name')} required value={form.name} onChange={set('name')} error={errors.name} maxLength={120} placeholder={tr('common:shared.fullName')} />
                            <Input label={tr('superAdmin:AdminFormCom.mobile')} type="tel" value={form.phone} onChange={set('phone')} error={errors.phone} maxLength={30} placeholder={tr('superAdmin:AdminFormCom.mobileNumber')} />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('common:shared.email')} type="email" required value={form.email} onChange={set('email')} error={errors.email} maxLength={150} placeholder="name@company.com" autoComplete="off" />
                            {!editing && (
                                <label className="cms-field">
                                    <span className="cms-field-label">{tr('common:shared.status')}</span>
                                    <span className="cms-field-control">
                                        <select className="w-full bg-transparent text-[13px] outline-none" value={form.status} onChange={set('status')} aria-label={tr('common:shared.status')}>
                                            <option value="active">{tr('common:shared.active')}</option>
                                            <option value="inactive">{tr('common:shared.inactive')}</option>
                                        </select>
                                    </span>
                                </label>
                            )}
                        </div>
                        {!editing && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <PasswordField label={tr('common:shared.temporaryPassword')} required value={form.password} onChange={set('password')} error={errors.password} maxLength={72} autoComplete="new-password" helperText={tr('common:more.t083c9d3f')} />
                                <div className="flex items-center">
                                    <Button text={tr('superAdmin:AdminFormCom.generatePassword')} variant="secondary" icon={FiRefreshCw} onClick={() => { setForm((c) => ({ ...c, password: temporaryPassword() })); setErrors((c) => ({ ...c, password: undefined })); }} />
                                </div>
                            </div>
                        )}
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('superAdmin:AdminFormCom.designation')} value={form.designation} onChange={set('designation')} maxLength={100} />
                            <Input label={tr('superAdmin:AdminFormCom.department')} value={form.department} onChange={set('department')} maxLength={100} />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('superAdmin:AdminFormCom.employeeId')} value={form.employee_id} onChange={set('employee_id')} maxLength={50} />
                            <Input label={tr('common:shared.joiningDate')} type="date" value={form.joining_date} onChange={set('joining_date')} />
                        </div>
                    </>
                )}
                <div className="mt-2 flex items-center justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={back} disabled={busy} />
                    <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('superAdmin:AdminFormCom.createAdmin')} type="submit" variant="primary" disabled={busy || loading} />
                </div>
            </form>
        </div>
    );
};

export default AdminFormCom;
