// Central inventory policy constants (one place to change a policy).
export const TRANSFER_OVERDUE_DAYS = 3; // a transfer still in transit after this many days is overdue (proposed rule from the reference analysis)
export const ISSUE_REASONS_ADJUST = Object.freeze(['physical_verification', 'damaged', 'loss', 'opening_balance_correction', 'authorized_discrepancy']);
export const ADJUST_REASON_LABELS = Object.freeze({
    physical_verification: 'Physical stock verification', damaged: 'Damaged materials', loss: 'Material loss',
    opening_balance_correction: 'Opening balance correction', authorized_discrepancy: 'Authorized stock discrepancy correction',
});
export const TRANSFER_DIRECTIONS = Object.freeze({ warehouse_to_site: 'Warehouse to site', site_to_warehouse: 'Site to warehouse', site_to_site: 'Site to site', warehouse_to_warehouse: 'Warehouse to warehouse' });
export const MAX_PAGE = 100;
