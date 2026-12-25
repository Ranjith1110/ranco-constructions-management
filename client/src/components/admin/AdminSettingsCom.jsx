import { useState } from 'react';
import { messageOf, useResource } from '../common/projects/projectHooks';
import { ErrorNotice } from '../common/projects/projectUi';
import CompanyDetailsPanel from './company/CompanyDetailsPanel';
import CompanyLogoPanel from './company/CompanyLogoPanel';
import { companyApi } from './company/companyApi';
import OfficeLocationPanel from './company/OfficeLocationPanel';
import ProjectSitesPanel from './company/ProjectSitesPanel';
import InvoiceProfilePanel from './InvoiceProfilePanel';
import { tr, useLanguage } from '../../i18n';

// Company Settings: one company profile (PostgreSQL company_settings) feeding every document, plus the office and project-site
// check-in locations. Nothing on this page is sample data: empty fields stay empty until an admin fills them in.
const AdminSettingsCom = () => {
    useLanguage();
    const { data, error, reload } = useResource((signal) => companyApi.get(signal), []);
    const [latest, setLatest] = useState(null);
    const [logoVersion, setLogoVersion] = useState(0);
    const company = latest ?? data?.company;
    const saved = (next) => setLatest((current) => ({ ...(current ?? data.company), ...next }));
    const logoChanged = async () => { const fresh = await companyApi.get().catch((err) => { throw new Error(messageOf(err)); }); setLatest(fresh.company); setLogoVersion((v) => v + 1); };

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-1">
                <p className="mb-1 text-xs font-medium text-(--cms-muted)">{tr('common:AdminSettingsCom.administration')}</p>
                <h1 className="text-(--cms-ink)">{tr('common:AdminSettingsCom.companySettings')}</h1>
                <p className="mt-2 text-[12px] font-medium text-(--cms-muted)">{company?.company_name || company?.legal_name || tr('common:AdminSettingsCom.companyNameNotSetYet')}</p>
            </div>
            {error && !data ? <div className="mt-4"><ErrorNotice message={error} onRetry={reload} /></div> : !company ? <p role="status" className="mt-4 text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                <div className="cms-form-panel mt-4 flex flex-col gap-4">
                    <CompanyLogoPanel hasLogo={company.has_logo} logoVersion={logoVersion} canEdit={data.can_edit} onChanged={logoChanged} />
                    <CompanyDetailsPanel key="details" company={company} callingCodes={data.calling_codes} canEdit={data.can_edit} onSaved={saved} />
                    <InvoiceProfilePanel key="financial" company={company} canEdit={data.can_edit} onSaved={saved} />
                    {data.can_edit ? (
                        <>
                            <OfficeLocationPanel />
                            <ProjectSitesPanel />
                        </>
                    ) : <p className="cms-panel p-4 text-sm text-(--cms-muted)">{tr('common:AdminSettingsCom.officeAndProjectSiteCheck')}</p>}
                </div>
            )}
        </div>
    );
};

export default AdminSettingsCom;
