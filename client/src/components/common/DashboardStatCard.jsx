import { FiArrowDownRight, FiArrowUpRight } from 'react-icons/fi';
import { tv } from '../../i18n/values';

const trendColors = {
    positive: 'text-(--cms-success)',
    negative: 'text-(--cms-danger)',
    neutral: 'text-(--cms-muted)',
};

const DashboardStatCard = ({ label, value, icon: Icon, trend, tone }) => {
    const TrendIcon = tone === 'positive' ? FiArrowUpRight : tone === 'negative' ? FiArrowDownRight : null;
    return (
        <dl className="cms-panel cms-kpi">
            <div className="cms-kpi-head">
                <dt className="cms-kpi-label">{tv(label)}</dt>
                {Icon && <span className="cms-stat-icon" aria-hidden="true"><Icon size={14} /></span>}
            </div>
            <dd className="cms-stat-value m-0 break-words">{value}</dd>
            {trend && (
                <dd className={`cms-kpi-meta flex items-center gap-1 font-medium ${trendColors[tone] ?? trendColors.neutral}`}>
                    {TrendIcon && <TrendIcon size={13} className="shrink-0" aria-hidden="true" />}
                    <span className="min-w-0">{trend}</span>
                </dd>
            )}
        </dl>
    );
};

export default DashboardStatCard;
