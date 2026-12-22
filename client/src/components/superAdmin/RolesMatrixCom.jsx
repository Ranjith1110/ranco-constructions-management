import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import WorkflowCom from '../common/workflow/WorkflowCom';
import CompanyAvatar from './CompanyAvatar';
import CompanyPicker from './CompanyPicker';
import IndividualAccess from './IndividualAccess';
import PermissionMatrix from './PermissionMatrix';
import { companyApi } from './superAdminApi';

const VIEWS = [['roles', 'Role permissions'], ['people', 'Individual people'], ['explorer', 'Access explorer']];
const permissionBadge = (c) => ({ on: c.permissions_customized, text: c.permissions_customized ? 'Custom permissions' : 'Default permissions' });
const avatar = (c) => <CompanyAvatar company={c} />;

const RolesMatrixCom = () => {
    const [view, setView] = useState('roles');
    const [companies, setCompanies] = useState(null);
    const [selected, setSelected] = useState(null); // never chosen automatically
    const [pending, setPending] = useState(null); // company waiting for "discard changes?"
    const [error, setError] = useState('');
    const dirty = useRef(false);
    const onDirtyChange = useCallback((value) => { dirty.current = value; }, []);

    const refresh = useCallback((signal) => companyApi.list(signal)
        .then((data) => { setCompanies(data.companies); setError(''); })
        .catch((e) => { if (e.name !== 'AbortError') setError(e.message); }), []);
    useEffect(() => {
        const controller = new AbortController();
        refresh(controller.signal);
        return () => controller.abort();
    }, [refresh]);

    const company = companies?.find((c) => c.id === selected);
    const select = (id) => {
        if (id === selected) return;
        if (dirty.current) return setPending(id);
        setSelected(id);
    };
    const open = (next) => {
        if (next === view) return;
        if (dirty.current && !window.confirm('Discard the changes you have not saved?')) return;
        dirty.current = false;
        setView(next);
    };

    return (
        <div className="cms-page flex w-full min-w-0 flex-col gap-4">
            <div className="cms-feature-header flex flex-col gap-1">
                <h1 className="text-(--cms-ink)">All Roles Matrix</h1>
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text="Retry" variant="secondary" onClick={() => refresh()} /></div>}
            {companies === null ? !error && <p className="text-sm text-(--cms-muted)">Loading companies…</p>
                : <CompanyPicker companies={companies} selected={selected} onSelect={select} badge={permissionBadge} avatar={avatar} />}

            {!company ? companies !== null && <p className="text-sm text-(--cms-muted)">Select a company to configure its role permissions.</p> : (
                <>
                    <div className="flex flex-col gap-1">
                        <h2 className="flex items-center gap-2 text-base font-bold text-(--cms-ink)"><CompanyAvatar company={company} />Permissions for: {company.name}</h2>
                        {!company.data_access && <p className="text-[13px] text-(--cms-muted)">This company has no access to business data yet, so its users cannot open business modules whatever is ticked here. The settings are kept for when it does.</p>}
                    </div>
                    <div role="tablist" aria-label="View" className="flex flex-wrap gap-2">
                        {VIEWS.map(([key, label]) => <button key={key} role="tab" type="button" aria-selected={view === key} className="cms-button" data-variant={view === key ? 'primary' : 'secondary'} onClick={() => open(key)}>{label}</button>)}
                    </div>
                    {view === 'roles' && <PermissionMatrix key={company.id} companyId={company.id} onDirtyChange={onDirtyChange} onSaved={refresh} />}
                    {view === 'people' && <IndividualAccess key={company.id} companyId={company.id} onDirtyChange={onDirtyChange} />}
                    {view === 'explorer' && <WorkflowCom key={company.id} companyId={company.id} embedded />}
                </>
            )}

            {pending && (
                <Shell id="matrix-switch-title" title="Discard unsaved changes?" confirmText="Discard" confirmVariant="danger" onCancel={() => setPending(null)} onConfirm={() => { dirty.current = false; setSelected(pending); setPending(null); }}>
                    <p>The changes you have not saved for <strong>{company?.name}</strong> will be lost.</p>
                </Shell>
            )}
        </div>
    );
};

export default RolesMatrixCom;
