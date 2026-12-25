import { useCallback, useEffect, useState } from 'react';
import { FiEye, FiX } from 'react-icons/fi';
import Button from '../Button';
import { enquiryUrl } from '../enquiry/enquiryConstants';
import { leadApi } from './leadApi';
import { tr, useLanguage } from '../../../i18n';

// Share and settings panel for the public enquiry form: link, on/off switch, heading, embed code, share and secure link
// regeneration. Only admin and project manager can change settings (the server enforces it; others see them read-only).
const WebFormDialog = ({ onClose, canEdit = true }) => {
    useLanguage();
    const [settings, setSettings] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [heading, setHeading] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState({ text: '', tone: 'ok' });
    const [preview, setPreview] = useState(false);
    const [confirmRegenerate, setConfirmRegenerate] = useState(false);

    const [reloadTick, setReloadTick] = useState(0);
    const load = useCallback(() => setReloadTick((n) => n + 1), []);
    useEffect(() => {
        const controller = new AbortController();
        leadApi.enquirySettings(controller.signal).then(({ settings: loaded }) => {
            setSettings(loaded);
            setHeading(loaded.heading);
            setLoadError('');
        }).catch((error) => { if (error.name !== 'AbortError') setLoadError(error.message); });
        return () => controller.abort();
    }, [reloadTick]);

    const url = enquiryUrl(settings?.link_key);
    const embed = `<iframe src="${url}" title="Enquiry form" width="100%" height="900" style="border:0" loading="lazy"></iframe>`;
    const say = (text, tone = 'ok') => setMessage({ text, tone });

    const save = async (body, okText) => {
        if (busy) return;
        setBusy(true);
        try {
            const { settings: next } = await leadApi.updateEnquirySettings(body);
            setSettings(next);
            setHeading(next.heading);
            say(okText);
        } catch (error) {
            say(error.message, 'error');
        } finally {
            setBusy(false);
        }
    };

    const regenerate = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const { settings: next } = await leadApi.regenerateEnquiryLink();
            setSettings(next);
            setConfirmRegenerate(false);
            say(tr('common:more.tfb00467f'));
        } catch (error) {
            say(error.message, 'error');
        } finally {
            setBusy(false);
        }
    };

    const copy = async (text, label) => {
        try {
            await navigator.clipboard.writeText(text);
            say(`${label} copied`);
        } catch {
            say(tr('common:more.t96d45b72'), 'error');
        }
    };

    const share = async () => {
        if (navigator.share) {
            try { await navigator.share({ title: tr('leads:WebFormDialog.constructionEnquiryForm'), url }); } catch { /* cancelled */ }
        } else copy(url, 'Link');
    };

    const disabled = busy || !canEdit;

    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby="web-form-title" className="cms-dialog relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden p-4">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 id="web-form-title" className="text-xl font-semibold text-(--cms-ink)">{tr('leads:WebFormDialog.webEnquiryForm')}</h2>
                        <p className="mt-1 max-w-sm text-xs leading-relaxed text-(--cms-muted)">{tr('leads:WebFormDialog.shareThisEnquiryFormWith')}</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label={tr('common:shared.close')} className="text-(--cms-muted) hover:text-(--cms-ink)"><FiX size={20} /></button>
                </div>

                {loadError && <p role="alert" className="mb-3 text-[13px] font-medium text-(--cms-danger)">{loadError} <button type="button" className="underline" onClick={load}>{tr('common:shared.tryAgain')}</button></p>}

                {settings && (
                    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
                        <label className="flex items-center justify-between gap-3 rounded-lg border border-(--cms-line) px-3 py-2">
                            <span className="text-[13px] font-semibold text-(--cms-ink)">{tr('leads:WebFormDialog.acceptingEnquiries')}
                                <span className="block text-xs font-normal text-(--cms-muted)">{settings.enabled ? tr('leads:WebFormDialog.theFormIsOpenTo') : tr('leads:WebFormDialog.theFormShowsAClosed')}</span>
                            </span>
                            <input type="checkbox" role="switch" className="h-5 w-5 shrink-0 accent-(--cms-brand-fill)" checked={settings.enabled} disabled={disabled} onChange={(e) => save({ enabled: e.target.checked }, e.target.checked ? tr('common:more.ta4771f91') : tr('common:more.te381756a'))} aria-label={tr('leads:WebFormDialog.acceptingEnquiries')} />
                        </label>

                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="web-form-heading" className="text-xs font-semibold text-(--cms-muted)">{tr('leads:WebFormDialog.formHeading')}</label>
                            <div className="flex gap-2">
                                <input id="web-form-heading" type="text" maxLength={120} value={heading} disabled={disabled} placeholder={tr('leads:WebFormDialog.letsDiscussYourConstructionProject')} onChange={(e) => setHeading(e.target.value)} className="cms-panel min-w-0 flex-1 bg-transparent px-3 py-2 text-[13px] text-(--cms-ink-2) outline-none focus:border-primary" />
                                <Button text={tr('common:shared.save')} variant="secondary" disabled={disabled || heading.trim() === settings.heading} onClick={() => save({ heading }, tr('common:more.t5eb1b611'))} />
                            </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="web-form-url" className="text-xs font-semibold text-(--cms-muted)">{tr('leads:WebFormDialog.publicLink')}</label>
                            <div className="cms-panel flex items-center gap-2 p-2">
                                <input id="web-form-url" type="text" readOnly value={url} onFocus={(e) => e.target.select()} className="w-full min-w-0 bg-transparent px-2 text-[13px] font-medium text-(--cms-ink-2) outline-none" />
                            </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                            <Button text={tr('leads:WebFormDialog.copyLink')} variant="primary" onClick={() => copy(url, 'Link')} />
                            <Button text={tr('leads:WebFormDialog.share')} variant="secondary" onClick={share} />
                            <a href={url} target="_blank" rel="noopener noreferrer" className="cms-button" data-variant="secondary">{tr('leads:WebFormDialog.openForm')}</a>
                            <Button text={preview ? tr('leads:WebFormDialog.hidePreview') : tr('leads:WebFormDialog.previewForm')} variant="secondary" icon={FiEye} onClick={() => setPreview((v) => !v)} />
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="web-form-embed" className="text-xs font-semibold text-(--cms-muted)">{tr('leads:WebFormDialog.embedCode')} <span className="font-normal">{tr('leads:WebFormDialog.forAPageOnYour')}</span></label>
                            <textarea id="web-form-embed" readOnly rows={3} value={embed} onFocus={(e) => e.target.select()} className="cms-panel resize-none bg-transparent px-3 py-2 font-mono text-xs text-(--cms-ink-2) outline-none" />
                            <div><Button text={tr('leads:WebFormDialog.copyEmbedCode')} variant="secondary" onClick={() => copy(embed, tr('common:more.t7884b9b4'))} /></div>
                        </div>

                        {canEdit && (
                            <div className="flex flex-col gap-2 rounded-lg border border-(--cms-line) p-3">
                                <p className="text-xs text-(--cms-muted)">{settings.key_protected ? tr('leads:WebFormDialog.thisFormUsesAPrivate') : tr('leads:WebFormDialog.theCurrentLinkWasShared')} {tr('leads:WebFormDialog.creatingANewLinkStops')}</p>
                                {confirmRegenerate ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-xs font-semibold text-(--cms-danger)">{tr('leads:WebFormDialog.replaceTheCurrentLink')}</span>
                                        <Button text={busy ? tr('common:shared.working') : tr('leads:WebFormDialog.yesCreateNewLink')} variant="primary" disabled={busy} onClick={regenerate} />
                                        <Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => setConfirmRegenerate(false)} />
                                    </div>
                                ) : (
                                    <div><Button text={tr('leads:WebFormDialog.createNewLink')} variant="secondary" disabled={busy} onClick={() => setConfirmRegenerate(true)} /></div>
                                )}
                            </div>
                        )}
                        {!canEdit && <p className="text-xs text-(--cms-muted)">{tr('leads:WebFormDialog.onlyAnAdminOrProject')}</p>}

                        <p className="min-h-4 text-xs font-medium" role="status">
                            {message.text && <span className={message.tone === 'error' ? 'text-(--cms-danger)' : 'text-(--cms-success)'}>{message.text}</span>}
                        </p>

                        {preview && <iframe title={tr('leads:WebFormDialog.enquiryFormPreview')} src={url} className="h-96 w-full shrink-0 rounded-lg border border-(--cms-line) bg-(--cms-canvas)" />}
                    </div>
                )}

                <div className="mt-4 flex justify-end border-t border-(--cms-line) pt-4">
                    <Button text={tr('leads:WebFormDialog.done')} variant="secondary" onClick={onClose} />
                </div>
            </div>
        </div>
    );
};

export default WebFormDialog;
