import { useSubmit } from '../projects/projectHooks';
import { ConfirmDialog } from '../projects/projectUi';
import { clientApi } from './clientApi';
import { originLabel } from './clientConstants';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Fact = ({ label, children }) => {
    useLanguage();
    return (
    <div className="flex items-baseline justify-between gap-4 py-1 text-[13px]">
        <dt className="shrink-0 text-(--cms-muted)">{tv(label)}</dt>
        <dd className="min-w-0 break-words text-end font-semibold text-(--cms-ink)">{children}</dd>
    </div>
);
};

/** Confirmation for a client soft delete. Nothing is sent until "Delete Client" is pressed; a refusal keeps the dialog open with the server's reason. */
const DeleteClientDialog = ({ client, onClose, onDeleted }) => {
    useLanguage();
    const { busy, error, run } = useSubmit(onClose);
    return (
        <ConfirmDialog id="delete-client-title" title={tr('clients:DeleteClientDialog.deleteClient')} confirmText={tr('common:more.tbb1910a4')} busy={busy} error={error} onCancel={onClose}
            onConfirm={() => run(async () => { await clientApi.remove(client.id); await onDeleted(client); })}>
            <p>{tr('clients:DeleteClientDialog.areYouSureYouWant')}</p>
            <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                <Fact label={tr('common:shared.name')}>{client.name}</Fact>
                {client.company && <Fact label={tr('common:shared.company')}>{client.company}</Fact>}
                <Fact label={tr('common:shared.email')}>{client.email || '—'}</Fact>
                <Fact label={tr('common:shared.source')}>{originLabel(client.origin)}</Fact>
                <Fact label={tr('common:shared.projects')}>{client.project_count}</Fact>
            </dl>
        </ConfirmDialog>
    );
};

export default DeleteClientDialog;
