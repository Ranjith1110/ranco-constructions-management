import { handler, ip, num, pickQuery, sendBuffer } from '../utils/controllerHelpers.js';
import * as master from '../services/inventoryMasterService.js';
import * as stock from '../services/inventoryStockService.js';
import * as grn from '../services/goodsReceiptService.js';
import * as issues from '../services/inventoryIssueService.js';
import * as transfers from '../services/inventoryTransferService.js';
import * as reports from '../services/inventoryReportService.js';
import * as recon from '../services/inventoryReconciliationService.js';

const key = (req) => req.get('Idempotency-Key');
const created = (res, r, extra = 201) => res.status(r.created === false ? 200 : extra).json(r);
const Q = {
    materials: ['search', 'category_id', 'status', 'page', 'limit'],
    stock: ['location_id', 'kind', 'material_id', 'category_id', 'project_id', 'search', 'availability', 'low_stock', 'cost_review', 'include_zero', 'page', 'limit'],
    receipts: ['from', 'to', 'location_id', 'vendor_id', 'purchase_order_id', 'material_id', 'search', 'page', 'limit'],
    issues: ['from', 'to', 'project_id', 'material_id', 'location_id', 'user_id', 'status', 'approval_type', 'page', 'limit'],
    transfers: ['direction', 'status', 'material_id', 'from_location_id', 'to_location_id', 'sent_by', 'from', 'to', 'overdue', 'search', 'page', 'limit'],
    consumption: ['project_id', 'material_id', 'from', 'to'],
};

export const units = handler(async (req, res) => res.json(await master.units()));
export const categories = handler(async (req, res) => res.json(await master.categories()));
export const createCategory = handler(async (req, res) => res.status(201).json(await master.saveCategory(req.user, null, req.body, ip(req))));
export const updateCategory = handler(async (req, res) => res.json(await master.saveCategory(req.user, num(req.params.id), req.body, ip(req))));
export const materials = handler(async (req, res) => res.json(await master.listMaterials(req.user, pickQuery(req.query, Q.materials))));
export const material = handler(async (req, res) => res.json(await master.getMaterial(req.user, num(req.params.id))));
export const createMaterial = handler(async (req, res) => res.status(201).json(await master.createMaterial(req.user, req.body, ip(req))));
export const updateMaterial = handler(async (req, res) => res.json(await master.updateMaterial(req.user, num(req.params.id), req.body, ip(req))));
export const deleteMaterial = handler(async (req, res) => res.json(await master.deleteMaterial(req.user, num(req.params.id), ip(req))));
export const locations = handler(async (req, res) => res.json(await master.listLocations(req.user, pickQuery(req.query, ['kind', 'status']))));
export const createLocation = handler(async (req, res) => res.status(201).json(await master.createWarehouse(req.user, req.body, ip(req))));
export const updateLocation = handler(async (req, res) => res.json(await master.updateLocation(req.user, num(req.params.id), req.body, ip(req))));
export const deleteLocation = handler(async (req, res) => res.json(await master.deleteWarehouse(req.user, num(req.params.id), ip(req))));
export const staffOptions = handler(async (req, res) => res.json(await master.staffOptions()));
export const productOptions = handler(async (req, res) => res.json(await master.productOptions()));
export const projectOptions = handler(async (req, res) => res.json(await master.projectOptions(req.user)));

export const stockList = handler(async (req, res) => res.json(await stock.stock(req.user, pickQuery(req.query, Q.stock))));
export const stockSummary = handler(async (req, res) => res.json(await stock.stockSummary(req.user, pickQuery(req.query, Q.stock))));
export const movements = handler(async (req, res) => res.json(await stock.movements(req.user, pickQuery(req.query, ['material_id', 'location_id', 'project_id', 'type', 'page', 'limit']))));
export const adjustments = handler(async (req, res) => res.json(await stock.listAdjustments(req.user, pickQuery(req.query, ['page', 'limit']))));
export const createAdjustment = handler(async (req, res) => created(res, await stock.createAdjustment(req.user, req.body, key(req), ip(req))));

export const receipts = handler(async (req, res) => res.json(await grn.listReceipts(req.user, pickQuery(req.query, Q.receipts))));
export const receipt = handler(async (req, res) => res.json(await grn.getReceipt(req.user, num(req.params.id))));
export const createReceipt = handler(async (req, res) => created(res, await grn.createReceipt(req.user, req.body, key(req), ip(req))));
export const orders = handler(async (req, res) => res.json(await grn.receivableOrders(req.user, pickQuery(req.query, ['search', 'all']))));
export const orderLines = handler(async (req, res) => res.json(await grn.orderLines(req.user, num(req.params.id))));

export const issueList = handler(async (req, res) => res.json(await issues.listIssues(req.user, pickQuery(req.query, Q.issues))));
export const issue = handler(async (req, res) => res.json(await issues.getIssue(req.user, num(req.params.id))));
export const createIssue = handler(async (req, res) => created(res, await issues.createIssue(req.user, req.body, key(req), ip(req))));
export const returnIssue = handler(async (req, res) => created(res, await issues.createReturn(req.user, num(req.params.id), req.body, key(req), ip(req))));

export const transferList = handler(async (req, res) => res.json(await transfers.listTransfers(req.user, pickQuery(req.query, Q.transfers))));
export const transfer = handler(async (req, res) => res.json(await transfers.getTransfer(req.user, num(req.params.id))));
export const createTransfer = handler(async (req, res) => created(res, await transfers.createTransfer(req.user, req.body, key(req), ip(req))));
export const transferAction = (action) => handler(async (req, res) => res.json(await transfers.act(req.user, num(req.params.id), action, req.body, ip(req))));

export const approvals = handler(async (req, res) => res.json(await reports.approvals(req.user, pickQuery(req.query, ['type', 'page', 'limit']))));
export const decide = (action) => handler(async (req, res) => {
    const id = num(req.params.id);
    if (req.params.type === 'issue') return res.json(await issues.decideIssue(req.user, id, action, req.body, ip(req)));
    if (req.params.type === 'transfer') return res.json(await transfers.act(req.user, id, action, req.body, ip(req)));
    return res.status(400).json({ message: 'Request type must be issue or transfer' });
});
export const consumption = handler(async (req, res) => res.json(await reports.consumption(req.user, pickQuery(req.query, Q.consumption))));
export const reconciliation = handler(async (req, res) => res.json(await recon.reconcile(req.user)));
const QUERY_FOR = { stock: Q.stock, valuation: Q.stock, receipts: Q.receipts, issues: Q.issues, transfers: Q.transfers, approvals: ['type'], consumption: Q.consumption };
const MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };
export const exportReport = handler(async (req, res) => {
    const { report, format } = req.params;
    if (!QUERY_FOR[report]) return res.status(400).json({ message: 'Unknown report' });
    const buf = await reports.exportReport(req.user, report, pickQuery(req.query, QUERY_FOR[report].filter((k) => k !== 'page' && k !== 'limit')), format, ip(req));
    return sendBuffer(res, buf, MIME[format], `inventory-${report}.${format}`);
});
