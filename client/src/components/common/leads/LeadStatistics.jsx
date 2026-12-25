import { FiAlertTriangle, FiAward, FiCalendar, FiStar, FiTarget } from 'react-icons/fi';
import { formatINRCompact } from './leadFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// The five pipeline KPIs. Every number comes from /leads/statistics (all non-archived leads, independent of the filters).
const LeadStatistics = ({ statistics }) => {
    useLanguage();
    const s = statistics;
    const cards = [
        { label: tr('leads:LeadStatistics.openLeads'), value: s ? s.open_count : '—', subtext: s ? `${formatINRCompact(s.open_value)} pipeline` : '', icon: FiTarget, tone: 'neutral' },
        { label: tr('leads:LeadStatistics.dueToday'), value: s ? s.due_today : '—', subtext: '', icon: FiCalendar, tone: 'neutral' },
        { label: tr('common:shared.overdue'), value: s ? s.overdue : '—', subtext: '', icon: FiAlertTriangle, tone: 'negative', hasDot: true },
        { label: tr('leads:LeadStatistics.newThisMonth'), value: s ? s.new_this_month : '—', subtext: '', icon: FiStar, tone: 'neutral' },
        { label: tr('leads:LeadStatistics.winRate'), value: s ? (s.win_rate === null ? '—' : `${s.win_rate}%`) : '—', subtext: s ? (s.win_rate === null ? tr('common:more.tc5ca2d93') : `${formatINRCompact(s.won_value)} won`) : '', icon: FiAward, tone: 'positive', hasDot: true },
    ];

    return (
        <div className="grid shrink-0 grid-cols-2 gap-4 lg:grid-cols-5">
            {cards.map((kpi) => {
                const Icon = kpi.icon;
                const positive = kpi.tone === 'positive';
                const negative = kpi.tone === 'negative';
                return (
                    <div key={kpi.label} className="cms-panel relative flex flex-col justify-between overflow-hidden p-4 transition-all duration-200 hover:border-(--cms-line-strong)">
                        <div className="flex items-start justify-between">
                            <p className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)">
                                {kpi.hasDot && <span className={`h-1.5 w-1.5 rounded-full ${positive ? 'bg-emerald-500' : 'bg-rose-500'}`} />}
                                <span className={negative ? 'text-(--cms-danger)' : positive ? 'text-(--cms-success)' : ''}>{tv(kpi.label)}</span>
                            </p>
                            <div className={`flex h-8 w-8 items-center justify-center rounded-lg bg-(--cms-subtle) text-(--cms-muted) ${positive ? 'bg-(--cms-success-bg) text-emerald-500' : ''} ${negative ? 'bg-(--cms-danger-bg) text-(--cms-danger)' : ''}`}>
                                <Icon size={16} />
                            </div>
                        </div>
                        <div className="mt-3">
                            <p className="cms-stat-value text-2xl font-bold tracking-tight text-(--cms-ink) tabular-nums">{kpi.value}</p>
                            <p className="mt-0.5 min-h-[16px] text-xs font-medium text-(--cms-muted)">{kpi.subtext}</p>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

export default LeadStatistics;
