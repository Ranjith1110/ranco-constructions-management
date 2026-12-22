import { useId } from 'react';

const Input = ({
    label,
    type = 'text',
    icon: Icon,
    rightIcon: RightIcon,
    error,
    helperText,
    disabled = false,
    className = '',
    id,
    ...props
}) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const helpId = error || helperText ? inputId + '-help' : undefined;

    return (
        <div className={`cms-field ${className}`}>
            {label && (
                <label htmlFor={inputId} className="cms-field-label">
                    {label}{props.required && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}
                </label>
            )}
            <div className="cms-field-control" data-invalid={Boolean(error)} data-disabled={disabled}>
                {Icon && <Icon size={15} className="shrink-0 cms-muted" aria-hidden="true" />}
                <input
                    id={inputId}
                    type={type}
                    disabled={disabled}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={helpId}
                    {...props}
                />
                {RightIcon && <RightIcon size={15} className="shrink-0 cms-muted" aria-hidden="true" />}
            </div>
            {helpId && (
                <p id={helpId} className={`text-[12.5px] ${error ? 'text-(--cms-danger)' : 'cms-muted'}`}>
                    {error || helperText}
                </p>
            )}
        </div>
    );
};

export default Input;
