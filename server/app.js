import searchRoutes from './routes/searchRoutes.js';
import permissionRoutes from './routes/permissionRoutes.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';

import { env } from './config/env.js';
import { notFound, errorHandler } from './middleware/errorMiddleware.js';
import { requestLogger } from './middleware/requestLogger.js';
import { noStore, originGuard } from './middleware/securityMiddleware.js';

import healthRoutes from './routes/healthRoutes.js';
import authRoutes from './routes/authRoutes.js';
import userRoutes, { roleRouter } from './routes/userRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import leadRoutes from './routes/leadRoutes.js';
import clientRoutes from './routes/clientRoutes.js';
import labourCategoryRoutes from './routes/labourCategoryRoutes.js';
import fieldOperationsRoutes from './routes/fieldOperationsRoutes.js';
import vendorRoutes from './routes/vendorRoutes.js';
import assetRoutes from './routes/assetRoutes.js';
import { requestContext } from './middleware/requestContext.js';
import auditRoutes from './routes/auditRoutes.js';
import workflowRoutes from './routes/workflowRoutes.js';
import themeRoutes from './routes/themeRoutes.js';
import languageRoutes from './routes/languageRoutes.js';
import superAdminRoutes from './routes/superAdminRoutes.js';
import estimateRoutes from './routes/estimateRoutes.js';
import productRoutes from './routes/productRoutes.js';
import enquiryRoutes from './routes/enquiryRoutes.js';
import financeRoutes from './routes/financeRoutes.js';
import expenseCategoryRoutes from './routes/expenseCategoryRoutes.js';
import payrollRoutes from './routes/payrollRoutes.js';
import inventoryRoutes from './routes/inventoryRoutes.js';
import invoiceRoutes from './routes/invoiceRoutes.js';
import companyRoutes, { siteLocationRouter } from './routes/companyRoutes.js';
import attendanceRoutes, { leaveRouter, siteVisitRouter, staffAttendanceRouter } from './routes/attendanceRoutes.js';
import procurementRoutes from './routes/procurementRoutes.js';

// Builds the Express app without opening a port, so tests can import it safely.
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', env.trustProxy);

app.use(requestLogger);
app.use(helmet());
app.use(
    cors({
        origin: env.frontendOrigin,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-CSRF-Token'],
        exposedHeaders: ['Content-Disposition', 'X-Export-Truncated'],
    })
);

// The public enquiry form is the only unauthenticated write: it gets a small body limit before the general parser.
app.use('/api/public', express.json({ limit: '20kb' }));
app.use('/api/estimates/templates/import', express.json({ limit: '1200kb' })); // template files up to 1 MB
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api', requestContext, noStore, originGuard);
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/roles', roleRouter);
app.use('/api/permissions', permissionRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/projects/:projectId/site-location', siteLocationRouter);
app.use('/api/projects', projectRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/audit-trail', auditRoutes);
app.use('/api/workflow', workflowRoutes);
app.use('/api/theme', themeRoutes);
app.use('/api/language', languageRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/products', productRoutes);
app.use('/api/estimates', estimateRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/labour', labourCategoryRoutes);
app.use('/api/field-operations', fieldOperationsRoutes);
app.use('/api/vendors', vendorRoutes);
app.use('/api/assets', assetRoutes);
app.use('/api/public/enquiries', enquiryRoutes);
app.use('/api/finance', expenseCategoryRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/company-settings', companyRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/staff-attendance', staffAttendanceRouter);
app.use('/api/leave-requests', leaveRouter);
app.use('/api/site-visit-requests', siteVisitRouter);
app.use('/api/procurement', procurementRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
