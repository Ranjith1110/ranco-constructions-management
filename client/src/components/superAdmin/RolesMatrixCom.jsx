import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import WorkflowCom from '../common/workflow/WorkflowCom';
import CompanyAvatar from './CompanyAvatar';
import CompanyPicker from './CompanyPicker';
import IndividualAccess from './IndividualAccess';
import PermissionMatrix from './PermissionMatrix';
import { companyApi } from './superAdminApi';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

const VIEWS = [['roles', 'Role permissions'], ['people', 'Individual people'], ['explorer', 'Access explorer']];
const permissionBadge = (c) => ({ on: c.permissions_customized, text: c.permissions_customized ? tr('superAdmin:RolesMatrixCom.customPermissions') : tr('superAdmin:RolesMatrixCom.defaultPermissions') });
const avatar = (c) => <CompanyAvatar company={c} />;

const RolesMatrixCom = () => {
    useLanguage();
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
        if (dirty.current && !window.confirm(tr('superAdmin:RolesMatrixCom.discardTheChangesYouHave'))) return;
        dirty.current = false;
        setView(next);
    };

    return (
        <div className="cms-page flex w-full min-w-0 flex-col gap-4">
            <div className="cms-feature-header flex flex-col gap-1">
                <h1 className="text-(--cms-ink)">{tr('superAdmin:RolesMatrixCom.allRolesMatrix')}</h1>
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => refresh()} /></div>}
            {companies === null ? !error && <p className="text-sm text-(--cms-muted)">{tr('superAdmin:RolesMatrixCom.loadingCompanies')}</p>
                : <CompanyPicker companies={companies} selected={selected} onSelect={select} badge={permissionBadge} avatar={avatar} />}

            {!company ? companies !== null && <p className="text-sm text-(--cms-muted)">{tr('superAdmin:RolesMatrixCom.selectACompanyToConfigure')}</p> : (
                <>
                    <div className="flex flex-col gap-1">
                        <h2 className="flex items-center gap-2 text-base font-bold text-(--cms-ink)"><CompanyAvatar company={company} />{tr('superAdmin:RolesMatrixCom.permissionsFor', { name: company.name })}</h2>
                        {!company.data_access && <p className="text-[13px] text-(--cms-muted)">{tr('superAdmin:RolesMatrixCom.thisCompanyHasNoAccess')}</p>}
                    </div>
                    <div role="tablist" aria-label={tr('common:shared.view')} className="flex flex-wrap gap-2">
                        {VIEWS.map(([key, label]) => <button key={key} role="tab" type="button" aria-selected={view === key} className="cms-button" data-variant={view === key ? 'primary' : 'secondary'} onClick={() => open(key)}>{tv(label)}</button>)}
                    </div>
                    {view === 'roles' && <PermissionMatrix key={company.id} companyId={company.id} onDirtyChange={onDirtyChange} onSaved={refresh} />}
                    {view === 'people' && <IndividualAccess key={company.id} companyId={company.id} onDirtyChange={onDirtyChange} />}
                    {view === 'explorer' && <WorkflowCom key={company.id} companyId={company.id} embedded />}
                </>
            )}

            {pending && (
                <Shell id="matrix-switch-title" title={tr('superAdmin:RolesMatrixCom.discardUnsavedChanges')} confirmText={tr('common:more.t36fff63c')} confirmVariant="danger" onCancel={() => setPending(null)} onConfirm={() => { dirty.current = false; setSelected(pending); setPending(null); }}>
                    <p>{tr('superAdmin:RolesMatrixCom.theChangesYouHaveNot')} <strong>{company?.name}</strong> {tr('superAdmin:RolesMatrixCom.willBeLost')}</p>
                </Shell>
            )}
        </div>
    );
};

export default RolesMatrixCom;
