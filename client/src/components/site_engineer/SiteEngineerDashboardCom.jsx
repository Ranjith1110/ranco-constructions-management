import DashboardCom from '../common/dashboard/DashboardCom';
import { tr, useLanguage } from '../../i18n';

// The engineer's dashboard is the shared Command Center; the server scopes every figure to the projects assigned to them.
const SiteEngineerDashboardCom = () => {
    useLanguage();
    return <DashboardCom title={tr('common:SiteEngineerDashboardCom.myDashboard')} />;
};

export default SiteEngineerDashboardCom;
