import AccessBadge from './AccessBadge';
import { ACCESS_KEYS } from './workflowFormat';

const MEANING = {
    allowed: 'The server permits it.', limited: 'Permitted only for assigned or owned records.', empty: 'Succeeds but returns no eligible records.',
    refused: 'The server rejects this role.', not_implemented: 'No server feature exists yet.', unverified: 'Not confirmed from the code.',
};

const AccessLegend = () => (
    <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Access legend">
        {ACCESS_KEYS.map((k) => <li key={k} className="flex items-center gap-1.5 text-[11px] text-(--cms-ink-2)"><AccessBadge access={k} /><span className="hidden xl:inline">{MEANING[k]}</span></li>)}
    </ul>
);

export default AccessLegend;
