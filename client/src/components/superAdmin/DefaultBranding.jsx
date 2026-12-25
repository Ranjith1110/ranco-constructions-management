import { Fragment, useEffect, useState } from 'react';
import Button from '../common/Button';
import PalettePreview from './PalettePreview';
import { companyApi } from './superAdminApi';
import { previewStyle } from './themePreview';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

const Swatch = ({ colour }) => {
    useLanguage();
    return (
    <span className="flex items-center gap-2 font-mono text-xs text-(--cms-ink)">
        <span aria-hidden="true" className="h-5 w-7 shrink-0 rounded border border-(--cms-input-line)" style={{ background: colour }} />{colour}
    </span>
);
};

/** The Ranco defaults, read from the server's token catalogue. Read-only: there is no way to edit or apply them from here. */
const DefaultBranding = () => {
    useLanguage();
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        companyApi.defaults(controller.signal)
            .then((next) => { setData(next); setError(''); })
            .catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
        return () => controller.abort();
    }, [attempt]);

    if (!data) {
        return error ? <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => setAttempt((n) => n + 1)} /></div>
            : <p className="text-sm text-(--cms-muted)">{tr('superAdmin:DefaultBranding.loadingDefaultBranding')}</p>;
    }

    const groups = [...new Set(data.tokens.map((t) => t.group))];
    return (
        <>
            <div className="flex flex-col gap-1">
                <h2 className="text-base font-bold text-(--cms-ink)">{tr('superAdmin:DefaultBranding.defaultRancoBranding')}</h2>
                <p className="text-[13px] text-(--cms-muted)">{tr('superAdmin:DefaultBranding.whatEveryCompanyWithoutIts')}</p>
            </div>
            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-4">
                    <section className="cms-panel p-4" aria-label={tr('common:shared.companyLogo')}>
                        <h3 className="mb-3 text-sm font-bold text-(--cms-ink)">{tr('superAdmin:DefaultBranding.defaultLogo')}</h3>
                        <div className="flex min-h-40 items-center justify-center rounded-lg border border-(--cms-line) bg-(--cms-surface) p-4">
                            <img src="/logo.png" alt={tr('superAdmin:DefaultBranding.defaultRancoLogo')} className="max-h-32 max-w-full rounded bg-white object-contain" />
                        </div>
                    </section>
                    <section className="cms-panel p-4" aria-label={tr('superAdmin:DefaultBranding.defaultColours')}>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-2">
                            {groups.map((group) => (
                                <Fragment key={group}>
                                    <h3 className="pt-2 text-sm font-bold text-(--cms-ink)">{group}</h3>
                                    <span className="pt-2 text-xs font-semibold text-(--cms-muted)">{tr('superAdmin:DefaultBranding.light')}</span>
                                    <span className="pt-2 text-xs font-semibold text-(--cms-muted)">{tr('superAdmin:DefaultBranding.dark')}</span>
                                    {data.tokens.filter((t) => t.group === group).map((t) => (
                                        <Fragment key={t.key}>
                                            <span className="min-w-0 text-[13px] text-(--cms-ink)">{tv(t.label)}</span>
                                            {t.light.vars.length ? <Swatch colour={t.light.default} /> : <span className="text-xs text-(--cms-muted)" title={tr('superAdmin:DefaultBranding.notUsedInTheLight')}>—</span>}
                                            <Swatch colour={t.dark.default} />
                                        </Fragment>
                                    ))}
                                </Fragment>
                            ))}
                        </div>
                    </section>
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                    {['light', 'dark'].map((mode) => (
                        <div key={mode}>
                            <p className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('superAdmin:DefaultBranding.previewDefault')} {mode === 'light' ? tr('superAdmin:DefaultBranding.light') : tr('superAdmin:DefaultBranding.dark')}</p>
                            <div inert><PalettePreview mode={mode} style={previewStyle(data.tokens, data.tint, {}, mode)} /></div>
                        </div>
                    ))}
                </div>
            </div>
        </>
    );
};

export default DefaultBranding;
