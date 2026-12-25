import { Routes, Route } from 'react-router-dom';
import RoleLayout from '../layouts/RoleLayout';
import ChangePasswordCom from '../components/common/auth/ChangePasswordCom';
import LoginCom from '../components/common/auth/LoginCom';
import { HomeRedirect, ProtectedRoute, PublicOnly, RequireSignIn } from '../components/common/auth/ProtectedRoute';

// Screens shared by several roles (role differences come from the role config)
import AuditTrailCom from '../components/common/auditTrail/AuditTrailCom';
import AssetsCom from '../components/common/assets/AssetsCom';
import AttendanceCom from '../components/common/attendance/AttendanceCom';
import StaffMonitorPage from '../components/common/attendance/monitor/StaffMonitorPage';
import StaffAttendanceCom from '../components/admin/staffAttendance/StaffAttendanceCom';
import AddClientsCom from '../components/common/clients/AddClientsCom';
import ClientDetailsCom from '../components/common/clients/ClientDetailsCom';
import ClientsCom from '../components/common/clients/ClientsCom';
import NotificationCenterCom from '../components/common/notifications/NotificationCenterCom';
import PublicEnquiryCom from '../components/common/enquiry/PublicEnquiryCom';
import DashboardCom from '../components/common/dashboard/DashboardCom';
import CreateEstimatesCom from '../components/common/estimates/CreateEstimatesCom';
import BoqEditorCom from '../components/common/estimates/BoqEditorCom';
import BoqTrackerCom from '../components/common/estimates/BoqTrackerCom';
import TemplateEditorCom from '../components/common/estimates/TemplateEditorCom';
import EstimateLibraryCom from '../components/common/estimates/EstimateLibraryCom';
import EstimatesCom from '../components/common/estimates/EstimatesCom';
import FieldOperationsCom from '../components/common/fieldOperations/FieldOperationsCom';
import FinanceAddExpenseCom from '../components/common/finance/FinanceAddExpenseCom';
import FinanceAddIncomeCom from '../components/common/finance/FinanceAddIncomeCom';
import FinanceCom from '../components/common/finance/FinanceCom';
import FinancePayrollCom from '../components/common/finance/FinancePayrollCom';
import InventoryCom from '../components/common/inventory/InventoryCom';
import AddLeadsCom from '../components/common/leads/AddLeadsCom';
import LeadDetailsCom from '../components/common/leads/LeadDetailsCom';
import LeadsCom from '../components/common/leads/LeadsCom';
import AddNewProjectCom from '../components/common/projects/AddNewProjectCom';
import EditProjectCom from '../components/common/projects/EditProjectCom';
import ProjectDetailsCom from '../components/common/projects/ProjectDetailsCom';
import ProjectDrawingViewerCom from '../components/common/projects/ProjectDrawingViewerCom';
import ProjectFinanceCom from '../components/common/projects/ProjectFinanceCom';
import ProjectProcurementCom from '../components/common/projects/ProjectProcurementCom';
import ProjectsCom from '../components/common/projects/ProjectsCom';
import AddVendorsCom from '../components/common/vendors/AddVendorsCom';
import VendorsAddProductsCom from '../components/common/vendors/VendorsAddProductsCom';
import VendorsCom from '../components/common/vendors/VendorsCom';

// Role-specific screens
import AdminSettingsCom from '../components/admin/AdminSettingsCom';
import AdminAddNewUsersCom from '../components/admin/user/AdminAddNewUsersCom';
import AdminUsersCom from '../components/admin/user/AdminUsersCom';
import ProjectManagerEditProjectCom from '../components/project_manager/project_manager_projects/ProjectManagerEditProjectCom';
import SiteEngineerDashboardCom from '../components/site_engineer/SiteEngineerDashboardCom';
import SiteEngineerLeadsCom from '../components/site_engineer/site_engineer_leads/SiteEngineerLeadsCom';
import VendorBidInvitationsCom from '../components/vendor/vendor_bid_invitations/VendorBidInvitationsCom';
import AdminFormCom from '../components/superAdmin/AdminFormCom';
import AdminManagementCom from '../components/superAdmin/AdminManagementCom';
import ColorPaletteCom from '../components/superAdmin/ColorPaletteCom';
import LanguageManagementCom from '../components/superAdmin/LanguageManagementCom';
import RolesMatrixCom from '../components/superAdmin/RolesMatrixCom';

const AppRoutes = () => {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<PublicOnly><LoginCom /></PublicOnly>} />
      <Route path="/change-password" element={<RequireSignIn><ChangePasswordCom /></RequireSignIn>} />

      {/* Public enquiry form: no sign-in, outside every workspace layout */}
      <Route path="/enquiry" element={<PublicEnquiryCom />} />

      {/* Super Admin Routes */}
      <Route path="/super-admin" element={<ProtectedRoute workspace="super-admin"><RoleLayout role="super-admin" /></ProtectedRoute>}>
        <Route index element={<AdminManagementCom />} />
        <Route path="admins/add" element={<AdminFormCom />} />
        <Route path="admins/:id/edit" element={<AdminFormCom />} />
        <Route path="roles-matrix" element={<RolesMatrixCom />} />
        <Route path="palette" element={<ColorPaletteCom />} />
        <Route path="languages" element={<LanguageManagementCom />} />
      </Route>

      {/* Admin Routes */}
      <Route path="/admin" element={<ProtectedRoute workspace="admin"><RoleLayout role="admin" /></ProtectedRoute>}>
        <Route path="notifications" element={<NotificationCenterCom />} />
        <Route index element={<DashboardCom />} />

        {/* 1. Projects Management Routes */}
        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/add" element={<AddNewProjectCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="projects/:id/edit" element={<EditProjectCom />} />

        <Route path="field-operations" element={<FieldOperationsCom />} />

        {/* 2. Leads Management Routes */}
        <Route path="leads" element={<LeadsCom />} />
        <Route path="leads/add" element={<AddLeadsCom />} />
        <Route path="leads/:id" element={<LeadDetailsCom />} />
        <Route path="leads/:id/edit" element={<AddLeadsCom />} />

        {/* 3. Client Management Routes */}
        <Route path="clients" element={<ClientsCom />} />
        <Route path="clients/:id" element={<ClientDetailsCom />} />
        <Route path="clients/add" element={<AddClientsCom />} />
        <Route path="clients/:id/edit" element={<AddClientsCom />} />

        {/* 4. Finance Management Routes */}
        <Route path="finance" element={<FinanceCom />} />
        <Route path="finance/income/add" element={<FinanceAddIncomeCom />} />
        <Route path="finance/expense/add" element={<FinanceAddExpenseCom />} />
        <Route path="finance/payroll" element={<FinancePayrollCom />} />

        {/* 5. Estimates Managements Routes */}
        <Route path="estimates" element={<EstimatesCom />} />
        <Route path="estimates/create" element={<CreateEstimatesCom />} />
        <Route path="estimates/library" element={<EstimateLibraryCom />} />
        <Route path="estimates/library/:templateId/edit" element={<TemplateEditorCom />} />
        <Route path="estimates/:estimateId/boq" element={<BoqEditorCom />} />

        {/* 6. Vendors Management Routes */}
        <Route path="vendors" element={<VendorsCom />} />
        <Route path="procurement/vendors" element={<VendorsCom />} />
        <Route path="vendors/add" element={<AddVendorsCom />} />
        <Route path="vendors/products/add" element={<VendorsAddProductsCom />} />

        {/* 7. Inventory Route */}
        <Route path="inventory" element={<InventoryCom />} />

        {/* 8. Assets Management Routes */}
        <Route path="assets" element={<AssetsCom />} />

        {/* 9. Users Management Routes */}
        <Route path="users" element={<AdminUsersCom />} />
        <Route path="staff-attendance" element={<StaffAttendanceCom />} />
        <Route path="users/add" element={<AdminAddNewUsersCom />} />
        <Route path="users/:id/edit" element={<AdminAddNewUsersCom />} />
        <Route path="audit-trail" element={<AuditTrailCom />} />

        {/* 10. Admin Settings Route */}
        <Route path="company-settings" element={<AdminSettingsCom />} />

      </Route>

      {/* Project Manager Routes */}
      <Route path="/project-manager" element={<ProtectedRoute workspace="project-manager"><RoleLayout role="project-manager" /></ProtectedRoute>}>
        <Route path="notifications" element={<NotificationCenterCom />} />
        <Route index element={<DashboardCom />} />
        <Route path="staff-attendance" element={<StaffMonitorPage />} />

        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/add" element={<AddNewProjectCom />} />
        <Route path="projects/:id/edit" element={<ProjectManagerEditProjectCom />} />

        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />

        <Route path="field-operations" element={<FieldOperationsCom />} />

        <Route path="leads" element={<LeadsCom />} />
        <Route path="leads/:id" element={<LeadDetailsCom />} />
        <Route path="leads/:id/edit" element={<AddLeadsCom />} />
        <Route path="leads/add" element={<AddLeadsCom />} />

        <Route path="clients" element={<ClientsCom />} />

        <Route path="clients/:id" element={<ClientDetailsCom />} />
        <Route path="clients/add" element={<AddClientsCom />} />
        <Route path="clients/:id/edit" element={<AddClientsCom />} />

        <Route path="finance" element={<FinanceCom />} />
        <Route path="finance/payroll" element={<FinancePayrollCom />} />
        <Route path="finance/add-income" element={<FinanceAddIncomeCom />} />
        <Route path="finance/add-expense" element={<FinanceAddExpenseCom />} />

        <Route path="estimates" element={<EstimatesCom />} />
        <Route path="estimates/create" element={<CreateEstimatesCom />} />
        <Route path="estimates/library" element={<EstimateLibraryCom />} />
        <Route path="estimates/library/:templateId/edit" element={<TemplateEditorCom />} />
        <Route path="estimates/:estimateId/boq" element={<BoqEditorCom />} />

        <Route path="vendors" element={<VendorsCom />} />
        <Route path="procurement/vendors" element={<VendorsCom />} />
        <Route path="vendors/add" element={<AddVendorsCom />} />
        <Route path="vendors/products/add" element={<VendorsAddProductsCom />} />

        <Route path="inventory" element={<InventoryCom />} />

        <Route path="assets" element={<AssetsCom />} />

        <Route path="my-attendance" element={<AttendanceCom />} />

      </Route>

      {/* --- SITE ENGINEER ROUTES --- */}
      <Route path="/site-engineer" element={<ProtectedRoute workspace="site-engineer"><RoleLayout role="site-engineer" /></ProtectedRoute>}>
        <Route path="notifications" element={<NotificationCenterCom />} />
        <Route index element={<SiteEngineerDashboardCom />} />

        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />

        <Route path="field-operations" element={<FieldOperationsCom />} />

        <Route path="leads" element={<SiteEngineerLeadsCom />} />
        <Route path="leads/:id" element={<LeadDetailsCom />} />
        <Route path="leads/:id/edit" element={<AddLeadsCom />} />
        <Route path="leads/add" element={<AddLeadsCom />} />

        <Route path="clients" element={<ClientsCom />} />

        <Route path="clients/:id" element={<ClientDetailsCom />} />

        <Route path="estimates" element={<EstimatesCom />} />
        <Route path="estimates/create" element={<CreateEstimatesCom />} />
        <Route path="estimates/library" element={<EstimateLibraryCom />} />
        <Route path="estimates/library/:templateId/edit" element={<TemplateEditorCom />} />
        <Route path="estimates/:estimateId/boq" element={<BoqEditorCom />} />

        <Route path="vendors" element={<VendorsCom />} />
        <Route path="procurement/vendors" element={<VendorsCom />} />
        <Route path="vendors/add" element={<AddVendorsCom />} />
        <Route path="vendors/products/add" element={<VendorsAddProductsCom />} />

        <Route path="inventory" element={<InventoryCom />} />

        <Route path="assets" element={<AssetsCom />} />

        <Route path="my-attendance" element={<AttendanceCom />} />
      </Route>

      {/* --- ACCOUNTANT ROUTES --- */}
      <Route path="/accountant" element={<ProtectedRoute workspace="accountant"><RoleLayout role="accountant" /></ProtectedRoute>}>
        <Route path="notifications" element={<NotificationCenterCom />} />
        <Route index element={<DashboardCom />} />
        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/add" element={<AddNewProjectCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/:id/edit" element={<EditProjectCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="leads" element={<LeadsCom />} />
        <Route path="leads/add" element={<AddLeadsCom />} />
        <Route path="leads/:id" element={<LeadDetailsCom />} />
        <Route path="leads/:id/edit" element={<AddLeadsCom />} />
        <Route path="clients" element={<ClientsCom />} />
        <Route path="clients/:id" element={<ClientDetailsCom />} />
        <Route path="clients/add" element={<AddClientsCom />} />
        <Route path="clients/:id/edit" element={<AddClientsCom />} />
        <Route path="finance" element={<FinanceCom />} />
        <Route path="finance/payroll" element={<FinancePayrollCom />} />
        <Route path="finance/add-income" element={<FinanceAddIncomeCom />} />
        <Route path="finance/add-expense" element={<FinanceAddExpenseCom />} />
        <Route path="estimates" element={<EstimatesCom />} />
        <Route path="estimates/create" element={<CreateEstimatesCom />} />
        <Route path="estimates/library" element={<EstimateLibraryCom />} />
        <Route path="estimates/library/:templateId/edit" element={<TemplateEditorCom />} />
        <Route path="estimates/:estimateId/boq" element={<BoqEditorCom />} />
        <Route path="inventory" element={<InventoryCom />} />
        <Route path="assets" element={<AssetsCom />} />
        <Route path="my-attendance" element={<AttendanceCom />} />
      </Route>

      {/* --- PROCUREMENT OFFICER ROUTES --- */}
      <Route path="/procurement-officer" element={<ProtectedRoute workspace="procurement-officer"><RoleLayout role="procurement-officer" /></ProtectedRoute>}>
        <Route path="notifications" element={<NotificationCenterCom />} />
        <Route index element={<DashboardCom />} />
        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/add" element={<AddNewProjectCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/:id/edit" element={<EditProjectCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="leads" element={<LeadsCom />} />
        <Route path="leads/add" element={<AddLeadsCom />} />
        <Route path="leads/:id" element={<LeadDetailsCom />} />
        <Route path="leads/:id/edit" element={<AddLeadsCom />} />
        <Route path="estimates" element={<EstimatesCom />} />
        <Route path="estimates/create" element={<CreateEstimatesCom />} />
        <Route path="estimates/library" element={<EstimateLibraryCom />} />
        <Route path="estimates/library/:templateId/edit" element={<TemplateEditorCom />} />
        <Route path="estimates/:estimateId/boq" element={<BoqEditorCom />} />
        <Route path="vendors" element={<VendorsCom />} />
        <Route path="procurement/vendors" element={<VendorsCom />} />
        <Route path="vendors/add" element={<AddVendorsCom />} />
        <Route path="vendors/products/add" element={<VendorsAddProductsCom />} />
        <Route path="inventory" element={<InventoryCom />} />
        <Route path="assets" element={<AssetsCom />} />
        <Route path="my-attendance" element={<AttendanceCom />} />
      </Route>

      {/* --- CLIENT ROUTES --- */}
      <Route path="/client" element={<ProtectedRoute workspace="client"><RoleLayout role="client" /></ProtectedRoute>}>
        <Route index element={<DashboardCom />} />
        <Route path="projects" element={<ProjectsCom />} />
        <Route path="projects/add" element={<AddNewProjectCom />} />
        <Route path="projects/:id" element={<ProjectDetailsCom />} />
        <Route path="projects/:id/edit" element={<EditProjectCom />} />
        <Route path="projects/:id/finance" element={<ProjectFinanceCom />} />
        <Route path="projects/:id/procurement" element={<ProjectProcurementCom />} />
        <Route path="projects/:id/boq-tracker" element={<BoqTrackerCom />} />
        <Route path="projects/:id/3d-viewer" element={<ProjectDrawingViewerCom />} />
        <Route path="field-operations" element={<FieldOperationsCom />} />
      </Route>

      {/* --- VENDOR ROUTES --- */}
      <Route path="/vendor" element={<ProtectedRoute workspace="vendor"><RoleLayout role="vendor" /></ProtectedRoute>}>
        <Route index element={<DashboardCom />} />
        <Route path="bid-invitations" element={<VendorBidInvitationsCom />} />
      </Route>

      <Route path="*" element={<HomeRedirect />} />

    </Routes>
  );
}

export default AppRoutes;