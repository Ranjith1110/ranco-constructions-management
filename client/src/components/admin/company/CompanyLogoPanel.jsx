import { useEffect, useRef, useState } from 'react';
import { FiImage, FiTrash2 } from 'react-icons/fi';
import Button from '../../common/Button';
import { messageOf } from '../../common/projects/projectHooks';
import { ConfirmDialog, FormError } from '../../common/projects/projectUi';
import { companyApi } from './companyApi';
import { tr, useLanguage } from '../../../i18n';

/** Company logo: preview, upload, replace, remove. The image is fetched through the authorised endpoint, never from a public URL. */
const CompanyLogoPanel = ({ hasLogo, logoVersion, canEdit, onChanged }) => {
    useLanguage();
    const [url, setUrl] = useState('');
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState('');
    const [confirm, setConfirm] = useState(false);
    const input = useRef(null);

    useEffect(() => {
        if (!hasLogo) return undefined;
        const controller = new AbortController();
        let objectUrl = '';
        companyApi.logo(controller.signal).then((blob) => { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); setLoadError(''); }, (err) => { if (err.name !== 'AbortError') setLoadError(messageOf(err)); });
        return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [hasLogo, logoVersion]);

    const choose = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setBusy(true); setError(''); setDone('');
        try { await companyApi.uploadLogo(file); setDone(hasLogo ? tr('settings:CompanyLogoPanel.logoReplaced') : tr('settings:CompanyLogoPanel.logoUploaded')); onChanged(); } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    const remove = async () => {
        setBusy(true); setError('');
        try { await companyApi.removeLogo(); setConfirm(false); setDone(tr('settings:CompanyLogoPanel.logoRemoved')); onChanged(); } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };

    return (
        <div className="cms-panel p-4">
            <h2 className="text-[16px] font-bold text-(--cms-ink)">{tr('common:shared.companyLogo')}</h2>
            <p className="mb-4 mt-1 text-xs font-medium text-(--cms-muted)">{tr('settings:CompanyLogoPanel.printedAtTheTopOf')}</p>
            <div className={`mb-4 flex min-h-40 w-full items-center justify-center rounded-lg border-2 border-dashed border-(--cms-line) p-4 ${hasLogo && url ? 'bg-white dark:bg-[#E8E8E8]' : 'bg-white dark:bg-(--cms-sunken)'}`}>
                {hasLogo && url ? <img src={url} alt={tr('settings:CompanyLogoPanel.currentCompanyLogo')} className="max-h-32 max-w-full object-contain" />
                    : hasLogo && loadError ? <p role="alert" className="text-sm text-(--cms-danger)">{loadError}</p>
                        : <div className="flex flex-col items-center gap-1 text-center text-(--cms-muted)"><FiImage size={28} aria-hidden="true" /><p className="text-sm font-medium">{tr('settings:CompanyLogoPanel.noLogoUploaded')}</p></div>}
            </div>
            <FormError message={error} />
            {done && <p role="status" className="mb-2 text-[13px] font-medium text-(--cms-success)">{done}</p>}
            {canEdit ? (
                <div className="flex flex-wrap items-center gap-3">
                    <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" onChange={choose} aria-label={tr('settings:CompanyLogoPanel.chooseLogoFile')} tabIndex={-1} />
                    <Button text={busy ? tr('common:shared.working') : hasLogo ? tr('settings:CompanyLogoPanel.replaceLogo') : tr('settings:CompanyLogoPanel.uploadLogo')} variant="primary" icon="FiImage" disabled={busy} onClick={() => input.current?.click()} />
                    {hasLogo && <button type="button" disabled={busy} onClick={() => setConfirm(true)} className="cms-button" data-variant="secondary"><FiTrash2 size={14} aria-hidden="true" />{tr('common:shared.remove')}</button>}
                </div>
            ) : <p className="text-xs text-(--cms-muted)">{tr('settings:CompanyLogoPanel.onlyAnAdminCanChange')}</p>}
            {confirm && <ConfirmDialog id="remove-logo" title={tr('settings:CompanyLogoPanel.removeCompanyLogo')} confirmText={tr('common:more.ta42817a0')} busy={busy} error={error} onConfirm={remove} onCancel={() => setConfirm(false)}>{tr('settings:CompanyLogoPanel.newDocumentsWillPrintWithout')}</ConfirmDialog>}
        </div>
    );
};

export default CompanyLogoPanel;
