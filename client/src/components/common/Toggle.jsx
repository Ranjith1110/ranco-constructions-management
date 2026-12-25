import { tv } from '../../i18n/values';
const Toggle = ({
    checked,
    onChange,
    label,
    description,
    disabled = false,
    className = '',
}) => (
    <label className={`inline-flex items-start gap-2.5 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${className}`}>
        <span className="relative mt-0.5 inline-flex shrink-0 items-center">
            <input
                type="checkbox"
                role="switch"
                className="peer sr-only"
                checked={checked}
                aria-checked={checked}
                onChange={(e) => !disabled && onChange(e.target.checked)}
                disabled={disabled}
            />
            <span
                aria-hidden="true"
                className={`h-5 w-9 rounded-full border transition-colors duration-150 ease-out peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--cms-ring) ${
                    checked ? 'border-transparent bg-(--cms-brand-fill)' : 'border-(--cms-line-strong) bg-(--cms-hover)'
                }`}
            />
            <span
                aria-hidden="true"
                className={`absolute start-[3px] top-[3px] h-3.5 w-3.5 rounded-full bg-(--cms-on-brand) shadow-sm transition-transform duration-150 ease-out ${
                    checked ? 'translate-x-4' : 'translate-x-0'
                }`}
            />
        </span>
        {(label || description) && (
            <span className="flex min-w-0 flex-col leading-tight">
                {label && <span className="text-[13px] font-medium text-(--cms-ink)">{tv(label)}</span>}
                {description && <span className={`text-[12.5px] text-(--cms-muted) ${label ? 'mt-0.5' : 'mt-px'}`}>{description}</span>}
            </span>
        )}
    </label>
);

export default Toggle;
