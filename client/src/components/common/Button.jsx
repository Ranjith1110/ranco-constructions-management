import { FiDownload, FiEdit2, FiGlobe, FiPlus, FiUploadCloud } from 'react-icons/fi';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

const icons = { FiDownload, FiEdit2, FiGlobe, FiPlus, FiUploadCloud };

const Button = ({ text = tr('common:shared.action'), onClick, variant = 'primary', icon, disabled = false, type = 'button', className = '' }) => {
    useLanguage();
    const Icon = typeof icon === 'string' ? icons[icon] : icon;

    return (
        <button className={`cms-button ${className}`} data-variant={variant} type={type} onClick={onClick} disabled={disabled}>
            {Icon && <Icon size={16} aria-hidden="true" />}
            {tv(text)}
        </button>
    );
};

export default Button;
