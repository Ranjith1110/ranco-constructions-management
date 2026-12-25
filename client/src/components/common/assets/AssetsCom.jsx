import { useState } from 'react';

// Child Tab Imports
import AssetsRegisterCom from './AssetsRegisterCom';
import AssetsUsageCom from './AssetsUsageCom';
import MaintenanceCom from './MaintenanceCom';
import CostCom from './CostCom';
import { toLabel } from '../formatLabel';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRole } from '../roleContext';
import { useAuth } from '../auth/useAuth';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { assetCaps } from './assetConstants';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

const TABS = ['REGISTER', 'USAGE', 'MAINTENANCE', 'COST'];

const AssetsCom = () => {
    useLanguage();
    const { persona, capabilities } = useRole();
    const { user } = useAuth();
    const { toast, notify } = useLeadToast();
    const { can } = usePermissions();
    const base = assetCaps(user?.role);
    const caps = {
        ...base, register: base.register && can('assets.manage'), maintain: base.maintain && can('assets.manage'), deploy: base.deploy && can('assets.assign'),
        review: base.review && can('assets.approve'), logUsage: base.logUsage && can('assets.record_usage'), reportBreakdown: base.reportBreakdown && can('assets.record_usage'),
        finance: base.finance && can('finance.view'),
    };
    const tabs = capabilities.assetCosts ? TABS : TABS.filter((tab) => tab !== 'COST');
    const [activeTab, setActiveTab] = useState('REGISTER');

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />

            {/* 1. HEADER */}
            <div className="cms-feature-header flex flex-col gap-1">
                <p className="mb-1 text-xs font-medium text-(--cms-muted)">
                    {tr('assets:AssetsCom.operations')}<PersonaSuffix />
                </p>
                <h1 className="flex items-center gap-3 text-(--cms-ink)">
                    {tr('assets:AssetsCom.assets')}
                </h1>
                <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                <p className={`${persona ? 'mt-1' : 'mt-2'} text-[12px] font-medium text-(--cms-muted)`}>
                    {tr('assets:AssetsCom.ownedAndRentedMachinesDaily')}
                </p>
            </div>

            {/* 2. TABS NAVIGATION */}
            <div className="flex overflow-x-auto border-b border-(--cms-line) custom-scrollbar mt-2">
                {tabs.map((tab) => (
                    <button
                        key={tab}
                        onClick={() => setActiveTab(tab)} aria-pressed={activeTab === tab}
                        className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${
                            activeTab === tab
                                ? 'border-primary text-(--cms-accent-text) dark:border-(--cms-accent)'
                                : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'
                        }`}
                    >
                        {toLabel(tab)}
                    </button>
                ))}
            </div>

            {/* 3. DYNAMIC TAB CONTENT */}
            <div className="mt-2">
                {activeTab === 'REGISTER' && <AssetsRegisterCom caps={caps} notify={notify} />}
                {activeTab === 'USAGE' && <AssetsUsageCom caps={caps} notify={notify} />}
                {activeTab === 'MAINTENANCE' && <MaintenanceCom caps={caps} notify={notify} />}
                {activeTab === 'COST' && <CostCom caps={caps} notify={notify} />}
            </div>

        </div>
    );
};

export default AssetsCom;