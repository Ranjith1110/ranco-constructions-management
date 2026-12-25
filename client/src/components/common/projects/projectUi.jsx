import { FiChevronDown, FiX } from 'react-icons/fi';
import Button from '../Button';
import { useDialogDismiss } from '../useDialogDismiss';
import { formatPercent } from './projectFormat';
import { selectClasses, selectContainerClasses } from './projectStyles';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';


/** Labelled native <select>. `options` are { value, label }. */
export const SelectField = ({ label, value, onChange, options, placeholder, required, error, disabled, name, className = '' }) => {
    useLanguage();
    return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
        {label && (
            <label className="text-xs font-semibold text-(--cms-ink-2)">
                {tv(label)}{required && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}
                <div className={`${selectContainerClasses} mt-1.5 font-normal`} data-invalid={Boolean(error)}>
                    <select name={name} className={selectClasses} value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={required} disabled={disabled} aria-invalid={error ? true : undefined}>
                        {placeholder !== undefined && <option value="">{placeholder}</option>}
                        {options.map((option) => <option key={option.value} value={option.value}>{tv(option.label)}</option>)}
                    </select>
                    <FiChevronDown size={16} className="pointer-events-none absolute end-3 text-(--cms-muted)" />
                </div>
            </label>
        )}
        {error && <p className="text-[12.5px] text-(--cms-danger)">{error}</p>}
    </div>
);
};

/** Bare filter select without a visible label (list toolbars). */
export const FilterSelect = ({ ariaLabel, value, onChange, options, className = '' }) => {
    useLanguage();
    return (
    <div className={`${selectContainerClasses} ${className}`}>
        <select aria-label={ariaLabel} className={selectClasses} value={value} onChange={(e) => onChange(e.target.value)}>
            {options.map((option) => <option key={option.value} value={option.value}>{tv(option.label)}</option>)}
        </select>
        <FiChevronDown size={14} className="pointer-events-none absolute end-3 text-(--cms-muted)" />
    </div>
);
};

export const ProgressBar = ({ value, className = '', label }) => {
    useLanguage();
    const percent = Math.max(0, Math.min(100, Number(value) || 0));
    return (
        <div className={`h-1.5 w-full overflow-hidden rounded-full bg-(--cms-hover) ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={label ?? tr('projects:projectUi.progress', { percent: formatPercent(percent) })}>
            <div className="h-full rounded-full bg-primary transition-all duration-200" style={{ width: `${percent}%` }} />
        </div>
    );
};

/** The one dialog shell of the project module (same markup as the lead dialogs). */
export const Dialog = ({ id, title, children, onClose, footer, wide = false }) => {
    useLanguage();
    useDialogDismiss(true, onClose);
    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby={id} className={`cms-dialog relative flex max-h-[92vh] w-full flex-col overflow-hidden p-4 sm:p-5 ${wide === 'xl' ? 'max-w-4xl' : wide ? 'max-w-2xl' : 'max-w-md'}`}>
                <div className="mb-3 flex items-start justify-between gap-3">
                    <h2 id={id} className="pt-1 text-[17px] font-semibold text-(--cms-ink)">{title}</h2>
                    <button type="button" onClick={onClose} aria-label={tr('common:shared.close')} className="cms-icon-button -me-1 -mt-1 shrink-0"><FiX size={18} aria-hidden="true" /></button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pe-1 text-[13px] text-(--cms-ink-2)">{children}</div>
                {footer && <div className="mt-4 flex flex-col-reverse justify-end gap-3 border-t border-(--cms-line) pt-4 sm:flex-row">{footer}</div>}
            </div>
        </div>
    );
};

/** Confirmation for destructive actions. */
export const ConfirmDialog = ({ id, title, confirmText, busy, error, onConfirm, onCancel, children }) => {
    useLanguage();
    return (
    <Dialog id={id} title={title} onClose={busy ? () => {} : onCancel} footer={(
        <>
            <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onCancel} disabled={busy} />
            <Button text={busy ? tr('common:shared.working') : confirmText} variant="danger" onClick={onConfirm} disabled={busy} />
        </>
    )}>
        {children}
        {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}
    </Dialog>
);
};

export const ErrorNotice = ({ message, onRetry }) => {
    useLanguage();
    return (
    <div role="alert" className="cms-panel flex flex-col items-start gap-3 p-4 text-[13px] font-medium text-(--cms-danger)">
        <span>{message}</span>
        {onRetry && <Button text={tr('common:shared.tryAgain')} variant="secondary" onClick={onRetry} />}
    </div>
);
};

/** Status / category chip using the existing badge tokens. tone: success | warning | danger | info | neutral. */
export const Badge = ({ tone = 'neutral', children }) => {
    useLanguage();
    return <span className="cms-badge" data-tone={tone}>{tv(children)}</span>;
};

/** Compact figure card used at the top of the financial tabs. */
export const StatCard = ({ label, value, note, tone = '' }) => {
    useLanguage();
    return (
    <div className="cms-panel min-w-0 p-3">
        <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
        <p className={`cms-stat-value mt-2 break-words text-xl font-bold tabular-nums tracking-tight ${tone || 'text-(--cms-ink)'}`}>{value}</p>
        {note && <p className="mt-1 text-xs text-(--cms-muted)">{note}</p>}
    </div>
);
};

export const EmptyPanel = ({ title, children }) => {
    useLanguage();
    return (
    <div className="cms-panel flex flex-col items-center gap-1 px-4 py-10 text-center">
        <h3 className="text-sm font-semibold text-(--cms-ink)">{title}</h3>
        {children && <p className="max-w-md text-[13px] text-(--cms-muted)">{children}</p>}
    </div>
);
};

/** Modal footer area message for a failed save. */
export const FormError = ({ message }) => {
    useLanguage();
    return (message ? <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{message}</p> : null);
};
