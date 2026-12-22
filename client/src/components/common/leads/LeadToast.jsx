import { FiAlertCircle, FiCheckCircle } from 'react-icons/fi';

const LeadToast = ({ toast }) => (
    <div className="pointer-events-none fixed right-4 top-4 z-50 max-w-[calc(100vw-2rem)]" role="status" aria-live="polite">
        {toast && (
            <div className="cms-panel pointer-events-auto flex items-center gap-3 px-4 py-3 text-[13px] font-semibold text-(--cms-ink) shadow-lg">
                {toast.type === 'error'
                    ? <FiAlertCircle size={16} className="shrink-0 text-(--cms-danger)" />
                    : <FiCheckCircle size={16} className="shrink-0 text-emerald-500" />}
                <span className="min-w-0 break-words">{toast.message}</span>
            </div>
        )}
    </div>
);

export default LeadToast;
