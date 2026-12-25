import { useCallback, useEffect, useState } from 'react';
import { request } from '../common/apiClient';
import Button from '../common/Button';
import i18n, { loadCatalogs, tr, useLanguage } from '../../i18n';
import { coverageOf } from '../../i18n/coverage';
import { useLanguageSettings } from '../../i18n/languageContext';
import { FALLBACK_LOCALE, LOCALES, localeInfo } from '../../i18n/locales';

const PREVIEW_KEYS = ['common:nav.dashboard', 'common:nav.projects', 'common:nav.finance', 'common:shared.saveChanges', 'common:shared.cancel', 'values:pending_approval', 'auth:LoginCom.signInWithYourWork'];
const name = (code) => localeInfo(code).nativeName;
const explain = (failure) => tr(`languages:errors.${failure.code}`, { defaultValue: failure.message });

const useCoverage = () => {
    const [coverage, setCoverage] = useState({});
    useEffect(() => {
        let active = true;
        (async () => {
            await Promise.all(LOCALES.map((l) => loadCatalogs(l.code)));
            const bundle = (code) => i18n.services.resourceStore.data[code] ?? {};
            if (active) setCoverage(Object.fromEntries(LOCALES.map((l) => [l.code, coverageOf(bundle(FALLBACK_LOCALE), bundle(l.code))])));
        })();
        return () => { active = false; };
    }, []);
    return coverage;
};

// Enabled and default choices, shared by the platform card and the company card.
const Choice = ({ value, available, onChange, disabled, code }) => (
    <>
        <td className="px-3 py-2">
            <input type="checkbox" aria-label={`${tr('languages:enabled')}: ${name(code)}`} checked={value.enabled.includes(code)}
                disabled={disabled || (code === FALLBACK_LOCALE && available === null) || value.default === code}
                onChange={(e) => onChange({ ...value, enabled: e.target.checked ? [...value.enabled, code] : value.enabled.filter((c) => c !== code) })} />
        </td>
        <td className="px-3 py-2">
            <input type="radio" name={available === null ? 'platform-default' : 'company-default'} aria-label={`${tr('languages:isDefault')}: ${name(code)}`}
                checked={value.default === code} disabled={disabled || !value.enabled.includes(code)} onChange={() => onChange({ ...value, default: code })} />
        </td>
    </>
);

const LanguageManagementCom = () => {
    useLanguage();
    const { refresh } = useLanguageSettings();
    const coverage = useCoverage();
    const [data, setData] = useState(null);
    const [platform, setPlatform] = useState(null);
    const [companyId, setCompanyId] = useState('');
    const [company, setCompany] = useState(null);
    const [preview, setPreview] = useState(null);
    const [message, setMessage] = useState({ type: '', text: '' });
    const [confirm, setConfirm] = useState(null);
    const [busy, setBusy] = useState(false);

    const draftOf = (c) => (c ? { inherit: c.inherits, enabled: c.enabled, default: c.default, version: c.version } : null);
    const load = useCallback(async (selected) => {
        const next = await request('/super-admin/languages');
        setData(next);
        setPlatform({ ...next.platform });
        setCompany(draftOf(next.companies.find((c) => String(c.id) === selected)));
    }, []);
    useEffect(() => {
        request('/super-admin/languages')
            .then((next) => { setData(next); setPlatform({ ...next.platform }); })
            .catch((failure) => setMessage({ type: 'error', text: failure.message }));
    }, []);

    const select = (id) => { setCompanyId(id); setCompany(draftOf(data.companies.find((c) => String(c.id) === id))); };

    const send = async (path, body) => {
        setBusy(true);
        setConfirm(null);
        setMessage({ type: '', text: '' });
        try {
            await request(path, { method: 'PUT', body });
            await load(companyId);
            await refresh();
            setMessage({ type: 'done', text: tr('languages:saved') });
        } catch (failure) {
            if (failure.code === 'STALE_SETTINGS') await load(companyId).catch(() => {});
            setMessage({ type: 'error', text: explain(failure) });
        } finally {
            setBusy(false);
        }
    };

    // Ask first when somebody has chosen a language that the change takes away.
    const guarded = (path, body, removed, companies) => {
        const affected = companies.some((c) => removed.some((code) => c.preferences[code]));
        if (affected) setConfirm({ path, body });
        else send(path, body);
    };
    const savePlatform = (next) => guarded('/super-admin/languages/platform', { enabled: next.enabled, default: next.default, version: data.platform.version },
        data.platform.enabled.filter((c) => !next.enabled.includes(c)), data.companies);
    const saveCompany = (next) => {
        const current = data.companies.find((c) => String(c.id) === companyId);
        const after = next.inherit ? data.platform.enabled : next.enabled;
        guarded(`/super-admin/languages/companies/${companyId}`, next.inherit ? { inherit: true, version: current.version } : { enabled: next.enabled, default: next.default, version: current.version },
            current.enabled.filter((c) => !after.includes(c)), [current]);
    };

    if (!data) return <p role="status" className="p-4 text-[13px] text-(--cms-muted)">{message.text || tr('languages:loading')}</p>;
    const selected = data.companies.find((c) => String(c.id) === companyId);

    return (
        <div className="flex flex-col gap-4">
            <div>
                <h1 className="text-xl text-(--cms-ink)">{tr('languages:title')}</h1>
                <p className="mt-1 text-[13px] text-(--cms-muted)">{tr('languages:intro')}</p>
            </div>
            {message.text && <p role={message.type === 'error' ? 'alert' : 'status'} className={`cms-panel p-3 text-[13px] font-medium ${message.type === 'error' ? 'text-(--cms-danger)' : 'text-(--cms-ink)'}`}>{message.text}</p>}
            {confirm && (
                <div role="alertdialog" aria-labelledby="lang-confirm" className="cms-panel flex flex-col gap-2 p-4">
                    <p id="lang-confirm" className="font-semibold text-(--cms-ink)">{tr('languages:confirmTitle')}</p>
                    <p className="text-[13px] text-(--cms-muted)">{tr('languages:confirmText')}</p>
                    <div className="flex gap-2"><Button text={tr('languages:confirm')} onClick={() => send(confirm.path, confirm.body)} /><Button text={tr('languages:cancel')} variant="secondary" onClick={() => setConfirm(null)} /></div>
                </div>
            )}

            <section className="cms-panel p-4" aria-labelledby="platform-languages">
                <h2 id="platform-languages" className="text-base text-(--cms-ink)">{tr('languages:platform')}</h2>
                <p className="mt-1 text-xs text-(--cms-muted)">{tr('languages:fallbackNote')}</p>
                <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[46rem] text-start text-[13px]">
                        <thead className="text-xs text-(--cms-muted)">
                            <tr>{['language', 'code', 'direction', 'enabled', 'isDefault', 'companies', 'translation'].map((k) => <th key={k} scope="col" className="px-3 py-2 text-start font-semibold">{tr(`languages:${k}`)}</th>)}<th /></tr>
                        </thead>
                        <tbody>
                            {data.locales.map((l) => {
                                const c = coverage[l.code];
                                const problems = c ? [...c.missing, ...c.empty, ...c.invalid] : [];
                                return (
                                    <tr key={l.code} className="border-t border-(--cms-line) align-top">
                                        <th scope="row" className="px-3 py-2 text-start font-semibold text-(--cms-ink)"><bdi lang={l.code}>{l.nativeName}</bdi><span className="block text-xs font-normal text-(--cms-muted)" dir="ltr">{l.name}</span></th>
                                        <td className="px-3 py-2"><bdi dir="ltr">{l.code}</bdi></td>
                                        <td className="px-3 py-2">{tr(`languages:${l.dir}`)}</td>
                                        <Choice code={l.code} value={platform} available={null} onChange={setPlatform} disabled={busy} />
                                        <td className="px-3 py-2 tabular-nums">{data.companies.filter((x) => x.enabled.includes(l.code)).length} / {data.companies.length}</td>
                                        <td className="px-3 py-2">
                                            {!c ? tr('languages:checking') : <>
                                                <span className="tabular-nums">{tr('languages:coverage', { percent: c.percent, available: c.available, total: c.total })}</span>
                                                <span className="block text-xs text-(--cms-muted)">{l.code === FALLBACK_LOCALE ? tr('languages:source') : tr('languages:reviewPending')}</span>
                                                {problems.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-(--cms-warning)">{tr('languages:problems', { missing: c.missing.length, empty: c.empty.length, invalid: c.invalid.length })} · {tr('languages:showKeys')}</summary><ul className="max-h-40 overflow-auto" dir="ltr">{problems.slice(0, 200).map((k) => <li key={k}>{k}</li>)}</ul></details>}
                                            </>}
                                        </td>
                                        <td className="px-3 py-2"><Button text={preview === l.code ? tr('languages:closePreview') : tr('languages:preview')} variant="secondary" disabled={!c} onClick={() => setPreview(preview === l.code ? null : l.code)} /></td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                {preview && (
                    <ul lang={preview} dir={localeInfo(preview).dir} className="mt-3 rounded-lg border border-(--cms-line) p-3 text-[13px] text-(--cms-ink)">
                        {PREVIEW_KEYS.map((k) => <li key={k} className="py-0.5">{i18n.getFixedT(preview)(k)}</li>)}
                    </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                    <Button text={busy ? tr('languages:saving') : tr('languages:save')} disabled={busy} onClick={() => savePlatform(platform)} />
                    <Button text={tr('languages:restore')} variant="secondary" disabled={busy} onClick={() => savePlatform(data.defaults)} />
                </div>
            </section>

            <section className="cms-panel p-4" aria-labelledby="company-languages">
                <h2 id="company-languages" className="text-base text-(--cms-ink)">{tr('languages:companySettings')}</h2>
                {data.companies.length === 0 ? <p className="mt-2 text-[13px] text-(--cms-muted)">{tr('languages:noCompanies')}</p> : (
                    <label className="mt-2 block max-w-sm text-xs font-semibold text-(--cms-muted)">{tr('languages:company')}
                        <select className="cms-input mt-1 w-full" value={companyId} onChange={(e) => select(e.target.value)}>
                            <option value="">{tr('languages:chooseCompany')}</option>
                            {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </label>
                )}
                {company && selected && (
                    <div className="mt-3 flex flex-col gap-3 text-[13px]">
                        <label className="flex items-center gap-2"><input type="checkbox" checked={company.inherit} onChange={(e) => setCompany({ ...company, inherit: e.target.checked })} />{tr('languages:inherit')}</label>
                        <table className="w-full max-w-lg">
                            <thead className="text-xs text-(--cms-muted)"><tr>{['language', 'offered', 'companyDefault'].map((k) => <th key={k} scope="col" className="px-3 py-2 text-start font-semibold">{tr(`languages:${k}`)}</th>)}</tr></thead>
                            <tbody>
                                {data.platform.enabled.map((code) => (
                                    <tr key={code} className="border-t border-(--cms-line)">
                                        <th scope="row" className="px-3 py-2 text-start font-medium"><bdi lang={code}>{name(code)}</bdi></th>
                                        <Choice code={code} value={company.inherit ? data.platform : company} available={data.platform.enabled} onChange={(v) => setCompany(v)} disabled={busy || company.inherit} />
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {Object.keys(selected.preferences).length > 0 && <p className="text-xs text-(--cms-muted)">{tr('languages:users', { summary: Object.entries(selected.preferences).map(([code, n]) => `${name(code)} ${n}`).join(' · ') })}</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button text={busy ? tr('languages:saving') : tr('languages:save')} disabled={busy} onClick={() => saveCompany(company)} />
                            <Button text={tr('languages:restore')} variant="secondary" disabled={busy} onClick={() => saveCompany({ inherit: true })} />
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
};

export default LanguageManagementCom;
