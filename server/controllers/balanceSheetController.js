import * as service from '../services/balanceSheetService.js';
import { handler, num, queryDate, queryText, sendBuffer } from '../utils/controllerHelpers.js';

const params = (req) => ({ range: queryText(req.query.range, 'Range') ?? 'all', from: queryDate(req.query.from, 'From'), to: queryDate(req.query.to, 'To') });

export const get = handler(async (req, res) => res.json(await service.getBalanceSheet(req.user, num(req.params.id), params(req))));
export const exportExcel = handler(async (req, res) => sendBuffer(res, await service.exportExcel(req.user, num(req.params.id), params(req)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `balance-sheet-${req.params.id}.xlsx`));
export const exportPdf = handler(async (req, res) => sendBuffer(res, await service.exportPdf(req.user, num(req.params.id), params(req)), 'application/pdf', `balance-sheet-${req.params.id}.pdf`));
