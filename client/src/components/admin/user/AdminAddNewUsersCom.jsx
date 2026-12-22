import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import Button from '../../common/Button';
import Input from '../../common/Input';
import PasswordField from '../../common/auth/PasswordField';
import { ASSIGNABLE_ROLE_OPTIONS } from '../../common/roleConfig';
import { userApi } from './userApi';

const EMPTY = { name: '', email: '', phone: '', role: 'site_engineer', designation: '', department: '', employee_id: '', joining_date: '', password: '' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Create (/admin/users/add) and edit (/admin/users/:id/edit) share one form. Role, status and password are never part
// of an edit: they have their own audited actions on the Users list.
const AdminAddNewUsersCom = () => {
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
        if (!form.name.trim()) found.name = 'Name is required';
        if (!EMAIL.test(form.email.trim())) found.email = 'Enter a valid email address';
        if (form.phone && !/^[0-9+()\-\s]{7,20}$/.test(form.phone)) found.phone = 'Enter a valid phone number';
        if (!editing) {
            if (form.password.length < 10) found.password = 'Use at least 10 characters';
            else if (!/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) found.password = 'Include a letter and a number';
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
                    <FiArrowLeft size={12} /> Back to users
                </button>
                <h1 className="text-(--cms-ink)">{editing ? 'Edit User' : 'New User'}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">
                    {editing ? 'Update profile details. Role, status and password are changed from the Users list.' : 'The account uses the temporary password below; the person must replace it at first sign-in.'}
                </p>
            </div>

            <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4">
                {failure && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{failure}</p>}
                {loading ? <p className="text-[13px] text-(--cms-muted)">Loading…</p> : (
                    <>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label="Name" required value={form.name} onChange={set('name')} error={errors.name} maxLength={120} placeholder="Full name" />
                            <Input label="Phone" type="tel" value={form.phone} onChange={set('phone')} error={errors.phone} maxLength={30} placeholder="Phone number" />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label="Email" type="email" required value={form.email} onChange={set('email')} error={errors.email} maxLength={150} placeholder="name@company.com" autoComplete="off" />
                            {!editing && <PasswordField label="Temporary password" required value={form.password} onChange={set('password')} error={errors.password} maxLength={72} autoComplete="new-password" helperText="At least 10 characters with a letter and a number." />}
                        </div>
                        {!editing && (
                            <label className="cms-field">
                                <span className="cms-field-label">Role <span className="cms-required">*</span></span>
                                <span className="cms-field-control">
                                    <select className="w-full bg-transparent text-[13px] outline-none" value={form.role} onChange={set('role')} aria-label="Role">
                                        {ASSIGNABLE_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                    </select>
                                </span>
                            </label>
                        )}
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label="Designation" value={form.designation} onChange={set('designation')} maxLength={120} />
                            <Input label="Department" value={form.department} onChange={set('department')} maxLength={120} />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Input label="Employee ID" value={form.employee_id} onChange={set('employee_id')} maxLength={50} />
                            <Input label="Joining date" type="date" value={form.joining_date} onChange={set('joining_date')} />
                        </div>
                    </>
                )}
                <div className="mt-2 flex items-center justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text="Cancel" variant="secondary" onClick={() => navigate('/admin/users')} disabled={busy} />
                    <Button text={busy ? 'Saving…' : editing ? 'Save changes' : 'Create user'} type="submit" variant="primary" disabled={busy || loading} />
                </div>
            </form>
        </div>
    );
};

export default AdminAddNewUsersCom;
