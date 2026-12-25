import { useState } from 'react';
import { leadApi } from './leadApi';
import { ConvertDialog, LostDialog, ReopenDialog } from './LeadDialogs';
import { stageLabel } from './leadConstants';
import { tr } from '../../../i18n';

/**
 * The one client-side path for moving a lead between stages. The overview stage bar, the Kanban board and the list
 * all call requestStage(); every stage change is saved by the same server endpoint.
 * - Won  -> conversion dialog, then POST /convert (never a plain stage write)
 * - Lost -> loss-reason dialog
 * - leaving Won/Lost -> reopen dialog
 * - anything else -> saved immediately
 * `hooks.start` / `hooks.fail` let the board show the move at once and put the card back if the save fails.
 */
export function useLeadStageFlow({ notify, onUpdated }) {
    const [pending, setPending] = useState(null); // { lead, target, kind }
    const [busyId, setBusyId] = useState(null);
    const [error, setError] = useState('');

    const finish = (lead, target, result, kind) => {
        onUpdated(result.lead);
        if (kind === 'convert') notify(tr('common:more.t30b7651b', { name: lead.name }));
        else if (target === 'lost') notify(tr('common:more.t39a32c10', { name: lead.name }));
        else if (kind === 'reopen') notify(tr('leads:useLeadStageFlow.leadReopenedIn', { target: stageLabel(target) }));
        else notify(tr('leads:useLeadStageFlow.leadMovedTo', { target: stageLabel(target) }));
    };

    const save = async (lead, target, kind, extra) => {
        setBusyId(lead.id);
        setError('');
        try {
            const result = kind === 'convert' ? await leadApi.convert(lead.id) : await leadApi.changeStage(lead.id, target, extra);
            finish(lead, target, result, kind);
            return true;
        } catch (failure) {
            setError(failure.message);
            return failure;
        } finally {
            setBusyId(null);
        }
    };

    const requestStage = async (lead, target, hooks = {}) => {
        if (busyId !== null || lead.stage === target) return;
        if (target === 'won') {
            if (lead.stage === 'lost') return notify(tr('leads:useLeadStageFlow.moveTheLostLeadBack'), 'error');
            return setPending({ lead, target, kind: 'convert' });
        }
        if (target === 'lost') {
            if (lead.stage === 'won') return notify(tr('leads:useLeadStageFlow.reopenTheConvertedLeadBefore'), 'error');
            return setPending({ lead, target, kind: 'lost' });
        }
        if (lead.stage === 'won' || lead.stage === 'lost') return setPending({ lead, target, kind: 'reopen' });

        hooks.start?.();
        const outcome = await save(lead, target, 'move', {});
        if (outcome !== true) {
            hooks.fail?.();
            notify(outcome.message, 'error');
        }
    };

    const confirm = async (extra = {}) => {
        const { lead, target, kind } = pending;
        const outcome = await save(lead, target, kind, extra);
        if (outcome === true) setPending(null);
    };
    const cancel = () => {
        if (busyId !== null) return;
        setPending(null);
        setError('');
    };

    let dialog = null;
    if (pending?.kind === 'convert') dialog = <ConvertDialog lead={pending.lead} busy={busyId !== null} error={error} onConfirm={() => confirm()} onCancel={cancel} />;
    if (pending?.kind === 'lost') dialog = <LostDialog lead={pending.lead} busy={busyId !== null} error={error} onConfirm={confirm} onCancel={cancel} />;
    if (pending?.kind === 'reopen') dialog = <ReopenDialog lead={pending.lead} target={pending.target} busy={busyId !== null} error={error} onConfirm={confirm} onCancel={cancel} />;

    return { requestStage, dialog, busyId };
}
