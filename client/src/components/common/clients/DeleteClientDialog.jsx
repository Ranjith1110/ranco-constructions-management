import { useSubmit } from '../projects/projectHooks';
import { ConfirmDialog } from '../projects/projectUi';
import { clientApi } from './clientApi';
import { originLabel } from './clientConstants';

const Fact = ({ label, children }) => (
    <div className="flex items-baseline justify-between gap-4 py-1 text-[13px]">
        <dt className="shrink-0 text-(--cms-muted)">{label}</dt>
        <dd className="min-w-0 break-words text-right font-semibold text-(--cms-ink)">{children}</dd>
    </div>
);

/** Confirmation for a client soft delete. Nothing is sent until "Delete Client" is pressed; a refusal keeps the dialog open with the server's reason. */
const DeleteClientDialog = ({ client, onClose, onDeleted }) => {
    const { busy, error, run } = useSubmit(onClose);
    return (
        <ConfirmDialog id="delete-client-title" title="Delete client" confirmText="Delete client" busy={busy} error={error} onCancel={onClose}
            onConfirm={() => run(async () => { await clientApi.remove(client.id); await onDeleted(client); })}>
            <p>Are you sure you want to delete this client? The client will no longer appear in the active Clients listing or be available for new project creation. Existing historical business records will be preserved.</p>
            <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                <Fact label="Name">{client.name}</Fact>
                {client.company && <Fact label="Company">{client.company}</Fact>}
                <Fact label="Email">{client.email || '—'}</Fact>
                <Fact label="Source">{originLabel(client.origin)}</Fact>
                <Fact label="Projects">{client.project_count}</Fact>
            </dl>
        </ConfirmDialog>
    );
};

export default DeleteClientDialog;
