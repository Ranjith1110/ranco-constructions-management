import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import Button from '../../common/Button';
import Input from '../../common/Input';
import PasswordField from '../../common/auth/PasswordField';
import { ASSIGNABLE_ROLE_OPTIONS } from '../../common/roleConfig';
import { userApi } from './userApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const EMPTY = { name: '', email: '', phone: '', role: 'site_engineer', designation: '', department: '', employee_id: '', joining_date: '', password: '' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Create (/admin/users/add) and edit (/admin/users/:id/edit) share one form. Role, status and password are never part
// of an edit: they have their own audited actions on the Users list.
const AdminAddNewUsersCom = () => {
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

    useEffect(() => {
        if (!editing) return undefined;
        const controller = new AbortController();
        userApi.get(id, controller.signal)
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
        if (!form.name.trim()) found.name = tr('common:shared.nameIsRequired');
        if (!EMAIL.test(form.email.trim())) found.email = tr('common:shared.enterAValidEmailAddress');
        if (form.phone && !/^[0-9+()\-\s]{7,20}$/.test(form.phone)) found.phone = tr('users:AdminAddNewUsersCom.enterAValidPhoneNumber');
        if (!editing) {
            if (form.password.length < 10) found.password = tr('common:shared.useAtLeast10Characters');
            else if (!/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) found.password = tr('users:AdminAddNewUsersCom.includeALetterAndA');
        }
        setErrors(found);
        setFailure('');
        if (Object.keys(found).length) return;

        const body = {
            name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || null,
            designation: form.designation.trim() || null, department: form.department.trim() || null,
            employee_id: form.employee_id.trim() || null, joining_date: form.joining_date || null,
        };
        setBusy(true);
        try {
            if (editing) await userApi.update(id, { ...body, version });
            else await userApi.create({ ...body, role: form.role, password: form.password });
            navigate('/admin/users', { replace: true });
        } catch (error) {
            setFailure(error.message);
            if (error.code === 'EMAIL_EXISTS') setErrors({ email: error.message });
            setBusy(false);
        }
    };

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-2">
                <button type="button" onClick={() => navigate('/admin/users')} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text)">
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('users:AdminAddNewUsersCom.backToUsers')}
                </button>
                <h1 className="text-(--cms-ink)">{editing ? tr('users:AdminAddNewUsersCom.editUser') : tr('users:AdminAddNewUsersCom.newUser')}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">
                    {editing ? tr('users:AdminAddNewUsersCom.updateProfileDetailsRoleStatus') : tr('users:AdminAddNewUsersCom.theAccountUsesTheTemporary')}
                </p>
            </div>

            <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4">
                {failure && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{failure}</p>}
                {loading ? <p className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                    <>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('common:shared.name')} required value={form.name} onChange={set('name')} error={errors.name} maxLength={120} placeholder={tr('common:shared.fullName')} />
                            <Input label={tr('common:shared.phone')} type="tel" value={form.phone} onChange={set('phone')} error={errors.phone} maxLength={30} placeholder={tr('common:shared.phoneNumber')} />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('common:shared.email')} type="email" required value={form.email} onChange={set('email')} error={errors.email} maxLength={150} placeholder="name@company.com" autoComplete="off" />
                            {!editing && <PasswordField label={tr('common:shared.temporaryPassword')} required value={form.password} onChange={set('password')} error={errors.password} maxLength={72} autoComplete="new-password" helperText={tr('common:more.t083c9d3f')} />}
                        </div>
                        {!editing && (
                            <label className="cms-field">
                                <span className="cms-field-label">{tr('common:shared.role')} <span className="cms-required">*</span></span>
                                <span className="cms-field-control">
                                    <select className="w-full bg-transparent text-[13px] outline-none" value={form.role} onChange={set('role')} aria-label={tr('common:shared.role')}>
                                        {ASSIGNABLE_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{tv(o.label)}</option>)}
                                    </select>
                                </span>
                            </label>
                        )}
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('users:AdminAddNewUsersCom.designation')} value={form.designation} onChange={set('designation')} maxLength={120} />
                            <Input label={tr('users:AdminAddNewUsersCom.department')} value={form.department} onChange={set('department')} maxLength={120} />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label={tr('users:AdminAddNewUsersCom.employeeId')} value={form.employee_id} onChange={set('employee_id')} maxLength={50} />
                            <Input label={tr('common:shared.joiningDate')} type="date" value={form.joining_date} onChange={set('joining_date')} />
                        </div>
                    </>
                )}
                <div className="mt-2 flex items-center justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => navigate('/admin/users')} disabled={busy} />
                    <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('users:AdminAddNewUsersCom.createUser')} type="submit" variant="primary" disabled={busy || loading} />
                </div>
            </form>
        </div>
    );
};

export default AdminAddNewUsersCom;
