import { ACCESS_LABEL, ACCESS_MARK, ACCESS_STYLE } from './workflowFormat';

const AccessBadge = ({ access, compact = false }) => (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${ACCESS_STYLE[access]}`} title={ACCESS_LABEL[access]}>
        <span aria-hidden="true">{ACCESS_MARK[access]}</span>
        <span className={compact ? 'sr-only' : ''}>{ACCESS_LABEL[access]}</span>
    </span>
);

export default AccessBadge;
