import { useCallback, useEffect, useRef, useState } from 'react';
import { FiImage, FiRotateCcw } from 'react-icons/fi';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import { useTheme } from '../common/themeContext';
import CompanyPicker from './CompanyPicker';
import DefaultBranding from './DefaultBranding';
import LogoCropDialog from './LogoCropDialog';
import PalettePreview from './PalettePreview';
import { companyApi } from './superAdminApi';
import { previewStyle, readabilityProblems } from './themePreview';
import { tr, useLanguage } from '../../i18n';
import { activeLocale } from '../../i18n/format';
import { tv } from '../../i18n/values';

const MODES = [['light', 'Light Theme'], ['dark', 'Dark Theme']];
const TABS = [['logo', 'Company Logo'], ...MODES];
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const HEX = /^#[0-9A-Fa-f]{6}$/;
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

const TokenRow = ({ token, mode, value, onChange }) => {
    useLanguage();
    const fallback = token[mode].default;
    const colour = value ?? fallback;
    // What is typed is kept separately until it is a complete colour, so partial input never reaches the preview.
    const [text, setText] = useState(colour);
    const [seen, setSeen] = useState(colour);
    if (seen !== colour) { setSeen(colour); setText(colour); }
    const invalid = !HEX.test(text);
    return (
        <li className="flex flex-wrap items-center gap-3 border-b border-(--cms-line) py-2 last:border-0">
            <input type="color" aria-label={tr('superAdmin:ColorPaletteCom.colourPicker', { label: token.label })} value={colour.toLowerCase()} onChange={(e) => onChange(token, e.target.value.toUpperCase())} className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-(--cms-input-line) bg-transparent p-0.5" />
            <div className="min-w-36 flex-1">
                <p className="text-[13px] font-semibold text-(--cms-ink)">{tv(token.label)}{value && <span className="ms-2 text-xs font-medium text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.changed')}</span>}</p>
                <p className="text-xs text-(--cms-muted)">{token.description}</p>
            </div>
            <input type="text" aria-label={tr('superAdmin:ColorPaletteCom.hexValue', { label: token.label })} aria-invalid={invalid} value={text} maxLength={7} spellCheck={false}
                onChange={(e) => { const next = e.target.value.trim(); setText(next); if (HEX.test(next)) onChange(token, next.toUpperCase()); }}
                onBlur={() => setText(colour)}
                className={`w-24 rounded-md border bg-(--cms-surface) px-2 py-1.5 font-mono text-xs text-(--cms-ink) ${invalid ? 'border-(--cms-danger)' : 'border-(--cms-input-line)'}`} />
            <button type="button" className="cms-icon-button" title={tr('superAdmin:ColorPaletteCom.resetTo', { fallback })} aria-label={tr('superAdmin:ColorPaletteCom.resetToDefault', { label: token.label })} disabled={!value} onClick={() => onChange(token, fallback)}><FiRotateCcw size={15} /></button>
        </li>
    );
};

// The editor for ONE company. It is remounted for each company, so no draft can carry over from another.
const BrandingEditor = ({ companyId, onDirty, onPublished }) => {
    useLanguage();
    const { isDarkMode } = useTheme();
    const [data, setData] = useState(null);
    const [draft, setDraft] = useState({ light: {}, dark: {} });
    const [upload, setUpload] = useState(null); // { file, url } chosen but not yet published
    const [removeLogo, setRemoveLogo] = useState(false);
    const [cropping, setCropping] = useState(null); // { file, url } being cropped, not yet part of the draft
    const [savedLogo, setSavedLogo] = useState(null);
    const [tab, setTab] = useState('logo');
    const [previewMode, setPreviewMode] = useState(isDarkMode ? 'dark' : 'light');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [confirm, setConfirm] = useState(null); // 'save' | 'light' | 'dark' | 'logo' | 'all'
    const input = useRef(null);

    const discard = useCallback((next) => {
        setDraft({ light: next.light, dark: next.dark });
        setUpload(null);
        setRemoveLogo(false);
    }, []);
    const apply = useCallback((next) => { setData((current) => ({ ...current, ...next })); discard(next); }, [discard]);
    const load = useCallback((signal) => companyApi.branding(companyId, signal)
        .then((next) => { apply(next); setError(''); })
        .catch((e) => { if (e.name !== 'AbortError') setError(e.message); }), [apply, companyId]);

    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal);
        return () => controller.abort();
    }, [load]);

    const hasLogo = data?.has_logo;
    const version = data?.version;
    useEffect(() => {
        if (!hasLogo) return undefined;
        const controller = new AbortController();
        let url = '';
        companyApi.logo(companyId, controller.signal)
            .then((blob) => { url = URL.createObjectURL(blob); setSavedLogo(url); })
            .catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
        return () => { controller.abort(); setSavedLogo(null); if (url) URL.revokeObjectURL(url); };
    }, [hasLogo, version, companyId]);

    useEffect(() => () => { if (upload) URL.revokeObjectURL(upload.url); }, [upload]);
    useEffect(() => () => { if (cropping) URL.revokeObjectURL(cropping.url); }, [cropping]);

    const dirty = Boolean(data) && (Boolean(upload) || removeLogo || !(same(data.light, draft.light) && same(data.dark, draft.dark)));
    useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
    useEffect(() => () => onDirty(false), [onDirty]);
    useEffect(() => {
        if (!dirty) return undefined;
        const warn = (event) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);

    if (!data) {
        return error ? <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => load()} /></div>
            : <p className="text-sm text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.loadingBranding')}</p>;
    }

    const name = data.company.name;
    const logo = upload?.url ?? (removeLogo ? null : savedLogo);
    const mode = tab === 'logo' ? previewMode : tab;
    const openTab = (key) => { setTab(key); if (key !== 'logo') setPreviewMode(key); };

    const change = (token, colour) => {
        setNotice('');
        setDraft((current) => {
            const next = { ...current[mode] };
            if (colour === token[mode].default) delete next[token.key]; else next[token.key] = colour;
            return { ...current, [mode]: next };
        });
    };

    const choose = (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setNotice('');
        // A first check for a quick answer; the server decodes and validates the file itself.
        if (!LOGO_TYPES.includes(file.type)) return setError(tr('superAdmin:ColorPaletteCom.uploadAPngJpegOr'));
        if (file.size > 2 * 1024 * 1024) return setError(tr('superAdmin:ColorPaletteCom.theLogoMustBeSmaller'));
        setError('');
        setCropping({ file, url: URL.createObjectURL(file) });
    };

    const useLogo = (file) => {
        setCropping(null);
        setRemoveLogo(false);
        setUpload({ file, url: URL.createObjectURL(file) });
    };

    const publish = async (action, message) => {
        setConfirm(null);
        setBusy(true);
        setError('');
        setNotice('');
        try {
            apply(await action());
            setNotice(message);
            onPublished();
        } catch (e) {
            setError(e.message);
        }
        setBusy(false);
    };
    const save = () => publish(
        () => companyApi.save(companyId, { version: data.version, ...draft, ...(removeLogo ? { remove_logo: true } : {}) }, upload?.file),
        tr('common:more.t0558b605', { name }),
    );
    const RESETS = { light: 'light theme', dark: 'dark theme', logo: 'logo', all: 'branding' };
    const reset = (what) => publish(() => companyApi.reset(companyId, { mode: what, version: data.version }), tr('common:more.tf7a0cf4d', { what: RESETS[what], name }));

    const problems = MODES.flatMap(([key]) => readabilityProblems(data, draft[key], key));
    const groups = [...new Set(data.tokens.map((t) => t.group))];
    const editable = data.tokens.filter((t) => t[mode].vars.length); // some colours exist in one theme only

    return (
        <>
            <div className="flex flex-col gap-1">
                <h2 className="text-base font-bold text-(--cms-ink)">{tr('superAdmin:ColorPaletteCom.editing', { name })}</h2>
                <p className="text-[13px] text-(--cms-muted)">
                    {data.customized ? tr('superAdmin:ColorPaletteCom.customBranding') : tr('superAdmin:ColorPaletteCom.defaultRancoBranding')}
                    {data.updated_at && `. Last published ${new Date(data.updated_at).toLocaleString(activeLocale('en-IN'), { dateStyle: 'medium', timeStyle: 'short' })}${data.updated_by ? ` by ${data.updated_by}` : ''}`}.
                    {!data.company.data_access && tr('superAdmin:ColorPaletteCom.thisCompanyHasNoAccess')}
                </p>
            </div>

            <div role="tablist" aria-label={tr('superAdmin:ColorPaletteCom.brandingSection')} className="flex flex-wrap gap-2">
                {TABS.map(([key, label]) => <button key={key} role="tab" type="button" aria-selected={tab === key} className="cms-button" data-variant={tab === key ? 'primary' : 'secondary'} onClick={() => openTab(key)}>{tv(label)}</button>)}
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-(--cms-danger-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)"><span>{error}</span><Button text={tr('superAdmin:ColorPaletteCom.reload')} variant="secondary" onClick={() => load()} /></div>}
            {notice && <p role="status" className="rounded-lg border border-(--cms-success-line) bg-(--cms-success-bg) px-3 py-2 text-[13px] font-medium text-(--cms-success)">{notice}</p>}
            {problems.length > 0 && (
                <div role="alert" className="rounded-lg border border-(--cms-warning-line) bg-(--cms-warning-bg) px-3 py-2 text-[13px] text-(--cms-warning)">
                    <p className="font-bold">{tr('superAdmin:ColorPaletteCom.theseColoursWouldBeHard')}</p>
                    <ul className="list-disc ps-5">{problems.map((p) => <li key={`${p.mode}-${p.label}`}>{p.mode === 'light' ? tr('superAdmin:ColorPaletteCom.light') : tr('superAdmin:ColorPaletteCom.dark')}: {tr('superAdmin:msg.contrast', { label: p.label, ratio: p.ratio, min: p.min })}</li>)}</ul>
                </div>
            )}

            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-4">
                    {tab === 'logo' ? (
                        <section className="cms-panel p-4" aria-label={tr('common:shared.companyLogo')}>
                            <h3 className="text-sm font-bold text-(--cms-ink)">{tr('common:shared.companyLogo')}</h3>
                            <p className="mb-4 mt-1 text-xs font-medium text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.shownInTheSidebarAnd')}</p>
                            <div className="mb-4 flex min-h-40 w-full items-center justify-center rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-surface) p-4">
                                <img src={logo ?? '/logo.png'} alt={logo ? tr('superAdmin:ColorPaletteCom.logoOf', { name }) : tr('superAdmin:ColorPaletteCom.defaultRancoLogo')} className="max-h-32 max-w-full rounded bg-white object-contain" />
                            </div>
                            <p className="mb-3 text-xs text-(--cms-muted)">{upload ? tr('superAdmin:ColorPaletteCom.newLogoSelectedSaveTo', { name: upload.file.name }) : removeLogo ? tr('superAdmin:ColorPaletteCom.theDefaultRancoLogoWill') : data.has_logo ? tr('superAdmin:ColorPaletteCom.customLogo') : tr('superAdmin:ColorPaletteCom.usingTheDefaultRancoLogo')}</p>
                            <input ref={input} type="file" accept={LOGO_TYPES.join(',')} className="sr-only" onChange={choose} aria-label={tr('superAdmin:ColorPaletteCom.chooseLogoFile')} tabIndex={-1} />
                            <div className="flex flex-wrap gap-3">
                                <Button text={data.has_logo || upload ? tr('superAdmin:ColorPaletteCom.replaceLogo') : tr('superAdmin:ColorPaletteCom.uploadLogo')} icon={FiImage} disabled={busy} onClick={() => input.current?.click()} />
                                <Button text={tr('superAdmin:ColorPaletteCom.restoreDefaultLogo')} variant="secondary" disabled={busy || (!upload && (!data.has_logo || removeLogo))} onClick={() => { setUpload(null); setRemoveLogo(Boolean(data.has_logo)); setNotice(''); }} />
                            </div>
                        </section>
                    ) : groups.map((group) => (
                        <section key={group} className="cms-panel p-4" aria-label={group}>
                            <h3 className="text-sm font-bold text-(--cms-ink)">{group}</h3>
                            <ul className="m-0 mt-1 list-none p-0">
                                {editable.filter((t) => t.group === group).map((t) => <TokenRow key={`${mode}-${t.key}`} token={t} mode={mode} value={draft[mode][t.key]} onChange={change} />)}
                            </ul>
                        </section>
                    ))}
                </div>
                <div className="min-w-0 xl:sticky xl:top-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.livePreview')} {name} · {mode === 'light' ? tr('superAdmin:ColorPaletteCom.light') : tr('superAdmin:ColorPaletteCom.dark')}</p>
                        {tab === 'logo' && <button type="button" className="text-xs font-semibold text-(--cms-accent-text) underline" onClick={() => setPreviewMode(mode === 'light' ? 'dark' : 'light')}>{tr(mode === 'light' ? 'superAdmin:msg.showDark' : 'superAdmin:msg.showLight')}</button>}
                    </div>
                    <PalettePreview mode={mode} logo={logo ?? '/logo.png'} style={previewStyle(data.tokens, data.tint, draft[mode], mode)} />
                </div>
            </div>

            <div className="bottom-0 sm:sticky z-20 flex flex-wrap items-center justify-end gap-3 border-t border-(--cms-line) bg-(--cms-surface) p-3">
                <p className="me-auto text-[13px] text-(--cms-muted)" role="status">{dirty ? tr('superAdmin:ColorPaletteCom.unsavedChangesFor', { name }) : tr('common:shared.noUnsavedChanges')}</p>
                <Button text={tr('superAdmin:ColorPaletteCom.resetAllBranding')} variant="secondary" disabled={busy || !data.customized} onClick={() => setConfirm('all')} />
                <Button text={tr('superAdmin:ColorPaletteCom.reset', { value: RESETS[tab] })} variant="secondary" disabled={busy} onClick={() => setConfirm(tab)} />
                <Button text={tr('superAdmin:ColorPaletteCom.discardChanges')} variant="secondary" disabled={!dirty || busy} onClick={() => { discard(data); setError(''); }} />
                <Button text={busy ? tr('common:shared.saving') : tr('superAdmin:ColorPaletteCom.saveAndApply')} disabled={!dirty || busy || problems.length > 0} onClick={() => setConfirm('save')} />
            </div>

            {cropping && <LogoCropDialog file={cropping.file} url={cropping.url} onApply={useLogo} onCancel={() => setCropping(null)} />}
            {confirm === 'save' && (
                <Shell id="branding-save-title" title={tr('superAdmin:ColorPaletteCom.publishBrandingFor', { name })} confirmText={tr('common:more.t56564005')} busy={busy} onCancel={() => setConfirm(null)} onConfirm={save}>
                    <p>{tr('superAdmin:ColorPaletteCom.theseChangesApplyToThe')} <strong>{name}</strong> {tr('superAdmin:ColorPaletteCom.onlyOtherCompaniesAndThe')}</p>
                </Shell>
            )}
            {confirm && confirm !== 'save' && (
                <Shell id="branding-reset-title" title={tr('superAdmin:ColorPaletteCom.resetOf', { value: RESETS[confirm], name })} confirmText={tr('common:more.t9797cb7c')} confirmVariant="danger" busy={busy} onCancel={() => setConfirm(null)} onConfirm={() => reset(confirm)}>
                    <p>{tr('superAdmin:ColorPaletteCom.thePublishedOf', { value: RESETS[confirm] })} <strong>{name}</strong> {tr('superAdmin:ColorPaletteCom.goesBackToTheRanco')}</p>
                </Shell>
            )}
        </>
    );
};

const ColorPaletteCom = () => {
    useLanguage();
    const [companies, setCompanies] = useState(null);
    const [selected, setSelected] = useState(null);
    const [pending, setPending] = useState(null); // { id } waiting for "discard changes?"; id null is the default view
    const [error, setError] = useState('');
    const dirty = useRef(false);

    const refresh = useCallback((signal) => companyApi.list(signal)
        .then((data) => { setCompanies(data.companies); setError(''); })
        .catch((e) => { if (e.name !== 'AbortError') setError(e.message); }), []);
    useEffect(() => {
        const controller = new AbortController();
        refresh(controller.signal);
        return () => controller.abort();
    }, [refresh]);
    const onDirty = useCallback((value) => { dirty.current = value; }, []);

    const select = (id) => {
        if (id === selected) return;
        if (dirty.current) return setPending({ id });
        setSelected(id);
    };

    return (
        <div className="cms-page flex w-full min-w-0 flex-col gap-4">
            <div className="cms-feature-header flex flex-col gap-1">
                <h1 className="text-(--cms-ink)">{tr('superAdmin:ColorPaletteCom.companyBranding')}</h1>
                <p className="text-[13px] text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.logoAndColoursOfEach')}</p>
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => refresh()} /></div>}
            {companies === null ? !error && <p className="text-sm text-(--cms-muted)">{tr('superAdmin:ColorPaletteCom.loadingCompanies')}</p>
                : <CompanyPicker companies={companies} selected={selected} onSelect={select} onCreated={async (company) => { await refresh(); select(company.id); }} />}

            {selected ? (
                <>
                    <div><Button text={tr('superAdmin:ColorPaletteCom.backToDefaultBranding')} variant="secondary" onClick={() => select(null)} /></div>
                    <BrandingEditor key={selected} companyId={selected} onDirty={onDirty} onPublished={refresh} />
                </>
            ) : <DefaultBranding />}

            {pending && (
                <Shell id="branding-switch-title" title={tr('superAdmin:ColorPaletteCom.discardUnsavedChanges')} confirmText={tr('common:more.t36fff63c')} confirmVariant="danger" onCancel={() => setPending(null)} onConfirm={() => { dirty.current = false; setSelected(pending.id); setPending(null); }}>
                    <p>{tr('superAdmin:ColorPaletteCom.theChangesYouHaveNot')}</p>
                </Shell>
            )}
        </div>
    );
};

export default ColorPaletteCom;
