import { useId, useState } from 'react';
import { FiEye, FiEyeOff } from 'react-icons/fi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Password input with a show/hide toggle, built on the same field styles as the shared Input component.
const PasswordField = ({ label, error, helperText, className = '', ...props }) => {
    useLanguage();
    const id = useId();
    const [visible, setVisible] = useState(false);
    const helpId = error || helperText ? `${id}-help` : undefined;

    return (
        <div className={`cms-field ${className}`}>
            <label htmlFor={id} className="cms-field-label">{tv(label)}{props.required && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}</label>
            <div className="cms-field-control" data-invalid={Boolean(error)}>
                <input id={id} type={visible ? 'text' : 'password'} aria-invalid={error ? true : undefined} aria-describedby={helpId} {...props} />
                <button
                    type="button"
                    onClick={() => setVisible((value) => !value)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-(--cms-muted) hover:text-(--cms-ink)"
                    aria-label={visible ? tr('auth:PasswordField.hidePassword') : tr('auth:PasswordField.showPassword')}
                    aria-pressed={visible}
                >
                    {visible ? <FiEyeOff size={16} aria-hidden="true" /> : <FiEye size={16} aria-hidden="true" />}
                </button>
            </div>
            {helpId && <p id={helpId} className={`text-[12.5px] ${error ? 'text-(--cms-danger)' : 'cms-muted'}`}>{error || helperText}</p>}
        </div>
    );
};

export default PasswordField;
