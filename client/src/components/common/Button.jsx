import { FiDownload, FiEdit2, FiGlobe, FiPlus, FiUploadCloud } from 'react-icons/fi';

const icons = { FiDownload, FiEdit2, FiGlobe, FiPlus, FiUploadCloud };

const Button = ({ text = 'Action', onClick, variant = 'primary', icon, disabled = false, type = 'button', className = '' }) => {
    const Icon = typeof icon === 'string' ? icons[icon] : icon;

    return (
        <button className={`cms-button ${className}`} data-variant={variant} type={type} onClick={onClick} disabled={disabled}>
            {Icon && <Icon size={16} aria-hidden="true" />}
            {text}
        </button>
    );
};

export default Button;
