import { useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import InventoryStock from './InventoryStock';
import InventoryReceive from './InventoryReceive';
import InventoryMovement from './InventoryMovement';
import InventoryIssueLog from './InventoryIssueLog';
import InventoryTransfers from './InventoryTransfers';
import InventoryApprovals from './InventoryApprovals';
import InventoryMasters from './InventoryMasters';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TABS = [
    ['stock', 'Stock'], ['receive', 'Receive'], ['movement', 'Issue or transfer'], ['issues', 'Issue log'],
    ['transfers', 'Transfers'], ['approvals', 'Approvals'], ['masters', 'Materials and locations'],
];

// Same rules as the server (services/inventoryAccess.js). The server is the authority; these only decide what is shown.
const capabilities = (role) => ({
    isAdmin: role === 'admin',
    isEngineer: role === 'site_engineer',
    canProcure: ['admin', 'project_manager', 'procurement_officer'].includes(role),
    canSeeCost: role !== 'site_engineer',
    canMove: role !== 'accountant',
});

const InventoryCom = () => {
    useLanguage();
    const { user } = useAuth();
    const { can } = usePermissions();
    const base = capabilities(user?.role);
    // `receive`, `masters` and movement each follow their own permission.
    const cap = { ...base, canMove: base.canMove && can('inventory.issue'), canReceive: base.canProcure && can('inventory.receive'), canManage: base.canProcure && can('inventory.manage') };
    const [tab, setTab] = useState('stock');
    const [refreshKey, setRefreshKey] = useState(0);
    const { toast, notify } = useLeadToast();
    const onChanged = () => setRefreshKey((k) => k + 1);
    const common = { notify, refreshKey, onChanged, canSeeCost: cap.canSeeCost };

    return (
        <section className="cms-page flex min-w-0 flex-col" aria-label={tr('inventory:InventoryCom.inventory')}>
            <LeadToast toast={toast} />
            <header className="cms-feature-header"><h1>{tr('inventory:InventoryCom.inventory')}</h1></header>
            <nav aria-label={tr('inventory:InventoryCom.inventorySections')} className="cms-tabs">
                {TABS.map(([id, label]) => (
                    <button key={id} type="button" className="cms-tab shrink-0 border-b-2 border-transparent" aria-pressed={tab === id} onClick={() => setTab(id)}>{tv(label)}</button>
                ))}
            </nav>
            <div className="min-w-0 pt-4">
                {tab === 'stock' && <InventoryStock key={refreshKey} isAdmin={cap.isAdmin} notify={notify} />}
                {tab === 'receive' && <InventoryReceive key={refreshKey} notify={notify} canReceive={cap.canReceive} isAdmin={cap.isAdmin} isEngineer={cap.isEngineer} />}
                {tab === 'movement' && (cap.canMove
                    ? <InventoryMovement notify={notify} onChanged={onChanged} isAdmin={cap.isAdmin} />
                    : <p className="cms-panel p-4 text-[13px] text-(--cms-muted)">{tr('inventory:InventoryCom.yourRoleCanViewStock')}</p>)}
                {tab === 'issues' && <InventoryIssueLog {...common} canReturn={cap.canMove} />}
                {tab === 'transfers' && <InventoryTransfers {...common} />}
                {tab === 'approvals' && <InventoryApprovals {...common} />}
                {tab === 'masters' && <InventoryMasters canManage={cap.canManage} notify={notify} onChanged={onChanged} />}
            </div>
        </section>
    );
};

export default InventoryCom;
