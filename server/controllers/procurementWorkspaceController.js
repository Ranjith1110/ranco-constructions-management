import * as quotes from '../services/quotationService.js';
import * as orders from '../services/purchaseOrderService.js';
import * as bids from '../services/bidPackageService.js';
import * as kpi from '../services/procurementSummaryService.js';
import { handler, ip, num, queryText, sendBuffer } from '../utils/controllerHelpers.js';

const key = (req) => req.get('Idempotency-Key') ?? undefined;
const pid = (req) => num(req.params.projectId);

export const summary = handler(async (req, res) => res.json(await kpi.summary(req.user, pid(req))));

export const listQuotations = handler(async (req, res) => res.json(await quotes.list(req.user, pid(req), { status: queryText(req.query.status, 'Status'), vendor_id: queryText(req.query.vendor_id, 'Vendor'), search: queryText(req.query.search, 'Search') })));
export const getQuotation = handler(async (req, res) => res.json(await quotes.getOne(req.user, pid(req), num(req.params.quotationId))));
export const createQuotation = handler(async (req, res) => { const r = await quotes.create(req.user, pid(req), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const updateQuotation = handler(async (req, res) => res.json(await quotes.update(req.user, pid(req), num(req.params.quotationId), req.body, ip(req))));
export const quotationAction = (name) => handler(async (req, res) => res.json(await quotes.transition(req.user, pid(req), num(req.params.quotationId), name, req.body, ip(req))));
export const convertQuotation = handler(async (req, res) => { const r = await orders.convert(req.user, pid(req), num(req.params.quotationId), req.body, ip(req)); res.status(r.created ? 201 : 200).json(r); });

export const listOrders = handler(async (req, res) => res.json(await orders.list(req.user, pid(req), { status: queryText(req.query.status, 'Status') })));
export const getOrder = handler(async (req, res) => res.json(await orders.getOne(req.user, pid(req), num(req.params.poId))));
export const updateOrder = handler(async (req, res) => res.json(await orders.update(req.user, pid(req), num(req.params.poId), req.body, ip(req))));
export const issueOrder = handler(async (req, res) => res.json(await orders.issue(req.user, pid(req), num(req.params.poId), req.body, ip(req))));
export const cancelOrder = handler(async (req, res) => res.json(await orders.cancel(req.user, pid(req), num(req.params.poId), req.body, ip(req))));
export const listPayments = handler(async (req, res) => res.json(await orders.listPayments(req.user, pid(req), num(req.params.poId))));
export const recordPayment = handler(async (req, res) => { const r = await orders.recordPayment(req.user, pid(req), num(req.params.poId), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const orderPdf = handler(async (req, res) => { const { buffer, filename } = await orders.buildPoPdf(req.user, pid(req), num(req.params.poId)); sendBuffer(res, buffer, 'application/pdf', filename); });
export const emailPreview = handler(async (req, res) => res.json(await orders.emailPreview(req.user, pid(req), num(req.params.poId))));
export const sendEmail = handler(async (req, res) => res.json(await orders.sendEmail(req.user, pid(req), num(req.params.poId), req.body, ip(req))));
export const whatsapp = handler(async (req, res) => res.json(await orders.whatsappLink(req.user, pid(req), num(req.params.poId))));

export const listBids = handler(async (req, res) => res.json(await bids.list(req.user, pid(req))));
export const getBid = handler(async (req, res) => res.json(await bids.getOne(req.user, pid(req), num(req.params.bidId))));
export const createBid = handler(async (req, res) => { const r = await bids.create(req.user, pid(req), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const updateBid = handler(async (req, res) => res.json(await bids.update(req.user, pid(req), num(req.params.bidId), req.body, ip(req))));
export const closeBid = handler(async (req, res) => res.json(await bids.closeBid(req.user, pid(req), num(req.params.bidId), req.body, ip(req))));
export const cancelBid = handler(async (req, res) => res.json(await bids.cancelBid(req.user, pid(req), num(req.params.bidId), req.body, ip(req))));
export const awardBid = handler(async (req, res) => res.json(await bids.award(req.user, pid(req), num(req.params.bidId), req.body, ip(req))));
