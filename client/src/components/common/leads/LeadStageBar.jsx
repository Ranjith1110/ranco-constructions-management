import { FiAward, FiXCircle } from 'react-icons/fi';
import { ACTIVE_STAGE_IDS, STAGES } from './leadConstants';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Eight-stage pipeline bar. The highlighted stage is the saved stage. Earlier stages get a soft tint only to show where the
// lead sits in the sequence; skipped stages are not claimed as completed work.
const LeadStageBar = ({ stage, onSelect, disabled }) => {
    useLanguage();
    const currentIndex = ACTIVE_STAGE_IDS.indexOf(stage);
    const button = (item, extra = '') => {
        const current = item.id === stage;
        const passed = !current && (stage === 'won' ? ACTIVE_STAGE_IDS.includes(item.id) : currentIndex > ACTIVE_STAGE_IDS.indexOf(item.id) && ACTIVE_STAGE_IDS.includes(item.id));
        let tone = 'text-(--cms-muted) hover:bg-(--cms-subtle) hover:text-(--cms-ink)';
        if (passed) tone = 'bg-(--cms-warning-bg) text-(--cms-warning) hover:bg-(--cms-subtle)';
        if (current) tone = 'bg-(--cms-brand-fill) text-(--cms-on-brand)';
        return { current, tone, extra };
    };

    return (
        <div className="cms-panel flex items-center gap-2 overflow-x-auto p-2 custom-scrollbar" role="group" aria-label={tr('leads:LeadStageBar.pipelineStage')}>
            {STAGES.slice(0, 6).map((item) => {
                const { current, tone } = button(item);
                return (
                    <button
                        key={item.id}
                        type="button"
                        disabled={disabled}
                        aria-current={current ? 'step' : undefined}
                        onClick={() => onSelect(item.id)}
                        ref={(node) => { if (current && node) node.scrollIntoView?.({ block: 'nearest', inline: 'center' }); }}
                        className={`shrink-0 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-wait disabled:opacity-70 ${tone}`}
                    >
                        {tv(item.label)}
                    </button>
                );
            })}
            <div className="mx-2 h-6 w-px shrink-0 bg-(--cms-line)" aria-hidden="true" />
            <button
                type="button"
                disabled={disabled}
                aria-current={stage === 'won' ? 'step' : undefined}
                onClick={() => onSelect('won')}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-wait disabled:opacity-70 ${stage === 'won' ? 'bg-emerald-500 text-white' : 'text-(--cms-success) hover:bg-(--cms-success-bg)'}`}
            >
                <FiAward size={14} /> {tr('common:shared.wonConvert')}
            </button>
            <button
                type="button"
                disabled={disabled}
                aria-current={stage === 'lost' ? 'step' : undefined}
                onClick={() => onSelect('lost')}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-wait disabled:opacity-70 ${stage === 'lost' ? 'bg-rose-500 text-white' : 'text-(--cms-danger) hover:bg-(--cms-danger-bg)'}`}
            >
                <FiXCircle size={14} /> {tr('common:shared.lost')}
            </button>
        </div>
    );
};

export default LeadStageBar;
