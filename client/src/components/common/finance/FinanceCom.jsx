import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../Button';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource } from '../projects/projectHooks';
import { ErrorNotice } from '../projects/projectUi';
import { toLabel } from '../formatLabel';
import { useRole, useRolePath } from '../roleContext';
import CompanyBalanceSheet from './CompanyBalanceSheet';
import { companyFinanceApi } from './companyFinanceApi';
import FinanceOverview from './FinanceOverview';
import GstReport from './GstReport';
import { tr, useLanguage } from '../../../i18n';

const TABS = ['OVERVIEW', 'BALANCE SHEET', 'GST REPORT'];

const FinanceCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { financeRoutes } = useRole();
    const { toast, notify } = useLeadToast();
    const [activeTab, setActiveTab] = useState('OVERVIEW');
    const projects = useResource((signal) => companyFinanceApi.projects(signal), []);

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="mt-1 text-(--cms-ink)">{tr('common:shared.finance')}</h1>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 sm:mt-0">
                    <Button text={tr('common:shared.addIncome')} variant="primary" icon="FiPlus" onClick={() => navigate(rolePath(financeRoutes.addIncome))} />
                    <Button text={tr('common:shared.addExpense')} variant="secondary" icon="FiPlus" onClick={() => navigate(rolePath(financeRoutes.addExpense))} />
                    <Button text={tr('finance:FinanceCom.payroll')} variant="secondary" onClick={() => navigate(rolePath('/finance/payroll'))} />
                </div>
            </div>

            <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist" aria-label={tr('finance:FinanceCom.financeSections')}>
                {TABS.map((tab) => (
                    <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)}
                        className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${activeTab === tab ? 'border-primary text-(--cms-accent-text)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>
                        {toLabel(tab)}
                    </button>
                ))}
            </div>

            {projects.error && !projects.data ? <ErrorNotice message={projects.error} onRetry={projects.reload} /> : !projects.data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:FinanceCom.loadingFinance')}</p> : (
                <div role="tabpanel">
                    {activeTab === 'OVERVIEW' && <FinanceOverview projects={projects.data.projects} />}
                    {activeTab === 'BALANCE SHEET' && <CompanyBalanceSheet projects={projects.data.projects} notify={notify} />}
                    {activeTab === 'GST REPORT' && <GstReport projects={projects.data.projects} notify={notify} />}
                </div>
            )}
        </div>
    );
};

export default FinanceCom;
