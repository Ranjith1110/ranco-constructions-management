import { useEffect, useRef, useState } from 'react';
import { FiCheck, FiGlobe } from 'react-icons/fi';
import { tr, useLanguage } from '../../i18n';
import { useLanguageSettings } from '../../i18n/languageContext';
import { LOCALES } from '../../i18n/locales';

/** The languages this person may use, each written in its own script. Renders nothing when there is no choice to make. */
export const LanguageOptions = ({ onPick }) => {
    const current = useLanguage();
    const { enabled, choose } = useLanguageSettings();
    const [failure, setFailure] = useState('');
    if (enabled.length < 2) return null;
    const pick = async (code) => {
        setFailure('');
        try {
            await choose(code);
            onPick?.();
        } catch (error) {
            setFailure(error.message);
        }
    };
    return (
        <div role="group" aria-label={tr('common:language.label')}>
            {LOCALES.filter((l) => enabled.includes(l.code)).map((l) => (
                <button key={l.code} type="button" role="menuitemradio" aria-checked={current === l.code} lang={l.code} className="cms-menu-item" onClick={() => pick(l.code)}>
                    <FiCheck size={15} aria-hidden="true" className={current === l.code ? '' : 'invisible'} />{l.nativeName}
                </button>
            ))}
            {failure && <p role="alert" className="px-3 py-1 text-xs text-(--cms-danger)">{failure}</p>}
        </div>
    );
};

const LanguageMenu = () => {
    useLanguage();
    const { enabled } = useLanguageSettings();
    const [open, setOpen] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const outside = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
        const escape = (event) => { if (event.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', outside);
        document.addEventListener('keydown', escape);
        return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
    }, [open]);

    if (enabled.length < 2) return null;
    return (
        <div className="relative" ref={ref}>
            <button type="button" className="cms-icon-button" aria-label={tr('common:language.label')} title={tr('common:language.label')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                <FiGlobe size={18} aria-hidden="true" />
            </button>
            {open && <div className="cms-popover !w-56" role="menu"><LanguageOptions onPick={() => setOpen(false)} /></div>}
        </div>
    );
};

export default LanguageMenu;
