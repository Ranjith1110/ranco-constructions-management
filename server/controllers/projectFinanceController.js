import { handler, ip, pickQuery } from '../utils/controllerHelpers.js';
import * as overview from '../services/projectFinanceService.js';
import * as income from '../services/incomeService.js';
import * as expenses from '../services/expenseService.js';
import * as invoices from '../services/invoiceService.js';

const pid = (req) => Number(req.params.id);
const key = (req) => req.get('Idempotency-Key');

export const getOverview = handler(async (req, res) => res.json(await overview.overview(req.user, pid(req), pickQuery(req.query, ['from', 'to']))));
export const getTransactions = handler(async (req, res) => res.json(await overview.transactions(req.user, pid(req), pickQuery(req.query, ['range', 'from', 'to', 'search', 'source']))));
export const getIncomeOptions = handler(async (req, res) => res.json(await income.unallocated(req.user, pid(req))));
export const postIncome = handler(async (req, res) => {
  const result = await income.recordIncome(req.user, pid(req), req.body, key(req), ip(req));
  res.status(result.created ? 201 : 200).json(result);
});
export const getExpenseOptions = handler(async (req, res) => res.json(await expenses.options(req.user, pid(req))));
export const getExpenses = handler(async (req, res) => res.json(await expenses.listExpenses(req.user, pid(req), pickQuery(req.query, ['search', 'source', 'from', 'to', 'limit', 'offset']))));
export const postExpense = handler(async (req, res) => {
  const result = await expenses.recordExpense(req.user, pid(req), req.body, key(req), ip(req));
  res.status(result.created ? 201 : 200).json(result);
});
export const reverseExpense = handler(async (req, res) => res.json(await expenses.reverseExpense(req.user, pid(req), Number(req.params.ledgerId), req.body, ip(req))));
export const listInvoices = handler(async (req, res) => res.json(await invoices.listForProject(req.user, pid(req), pickQuery(req.query, ['search', 'status', 'payment', 'from', 'to']))));
export const createInvoice = handler(async (req, res) => {
  const result = await invoices.create(req.user, pid(req), req.body, key(req), ip(req));
  res.status(result.created ? 201 : 200).json(result);
});
