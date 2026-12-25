import StaffMonitor from './StaffMonitor';
import { tr, useLanguage } from '../../../../i18n';

// The Project Manager's full attendance monitoring screen (reached from the dashboard's "View All Attendance").
// The server limits it to staff on live projects; there are no correction tools here.
const StaffMonitorPage = () => {
    useLanguage();
    return (
    <div className="cms-page flex w-full flex-col">
        <div className="cms-feature-header flex flex-col gap-1">
            <p className="mb-1 text-xs font-medium text-(--cms-muted)">{tr('attendance:StaffMonitorPage.projectManager')}</p>
            <h1 className="text-(--cms-ink)">{tr('attendance:StaffMonitorPage.staffAttendance')}</h1>
            <p className="mt-2 text-[12px] font-medium text-(--cms-muted)">{tr('attendance:StaffMonitorPage.staffOnYourProjectsConstruction')}</p>
        </div>
        <div className="cms-panel mt-4 p-4"><StaffMonitor /></div>
    </div>
);
};

export default StaffMonitorPage;
