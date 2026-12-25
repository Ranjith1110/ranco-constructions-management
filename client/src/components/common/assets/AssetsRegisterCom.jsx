import { useUrlSearch } from '../search/useUrlSearch';
import { useState } from 'react';
import { FiEdit2, FiPlus } from 'react-icons/fi';
import Button from '../Button';
import { useDebounced } from '../leads/leadHooks';
import { formatINR } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { assetApi } from './assetApi';
import { ASSET_STATUS, OWNERSHIP, RENTAL_UNIT } from './assetConstants';
import { AssetFormDialog, DeployDialog, ReturnDialog } from './AssetDialogs';
import { AssetHistory } from './AssetHistory';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const rateText = (a, money) => {
    if (a.ownership === 'owned') return money && a.purchase_value != null ? tr('assets:AssetsRegisterCom.boughtFor', { purchase_value: formatINR(a.purchase_value) }) : 'Owned';
    if (!money) return `${OWNERSHIP[a.ownership]} · ${RENTAL_UNIT[a.rental_unit] ?? ''}`;
    return `${formatINR(a.rental_rate)} ${RENTAL_UNIT[a.rental_unit] ?? ''}${a.fuel_included ? ' · fuel included' : ''}`;
};

const AssetsRegisterCom = ({ caps, notify }) => {
    useLanguage();
    const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
    useUrlSearch(setSearch);
    const [status, setStatus] = useState('');
    const [ownership, setOwnership] = useState('');
    const q = useDebounced(search, 300);
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [open, setOpen] = useState(null);
    const { data, error, loading, reload } = useResource((signal) => assetApi.list({ search: q, status, ownership }, signal), [q, status, ownership, version]);
    const refresh = () => { setDialog(null); setVersion((n) => n + 1); };
    const assets = data?.assets ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
                {caps.register && <Button text={tr('assets:AssetsRegisterCom.addAsset')} variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'form', editing: null })} />}
                <div className="cms-field-control min-w-[12rem] flex-1"><input aria-label={tr('assets:AssetsRegisterCom.searchAssets')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('assets:AssetsRegisterCom.searchNameCodeRegistrationOr')} className="w-full bg-transparent text-[13px] text-(--cms-ink-2) outline-none" /></div>
                <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={setStatus} className="w-44" options={[{ value: '', label: tr('common:shared.allStatuses') }, ...Object.entries(ASSET_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
                <FilterSelect ariaLabel={tr('common:more.te96268bc')} value={ownership} onChange={setOwnership} className="w-40" options={[{ value: '', label: tr('assets:AssetsRegisterCom.allOwnership') }, ...Object.entries(OWNERSHIP).map(([value, label]) => ({ value, label }))]} />
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('assets:AssetsRegisterCom.loadingAssets')}</p> : assets.length === 0 ? (
                <EmptyPanel title={q || status || ownership ? tr('assets:AssetsRegisterCom.noAssetsMatch') : tr('assets:AssetsRegisterCom.noAssetsRegisteredYet')}>{q || status || ownership ? tr('assets:AssetsRegisterCom.tryADifferentSearchOr') : caps.register ? tr('assets:AssetsRegisterCom.addTheFirstMachineTo') : tr('assets:AssetsRegisterCom.registeredEquipmentWillAppearHere')}</EmptyPanel>
            ) : (
                <ul className="flex flex-col gap-2">
                    {assets.map((a) => {
                        const st = ASSET_STATUS[a.status];
                        return (
                            <li key={a.id} className="rounded-lg border border-(--cms-line) bg-(--cms-surface)">
                                <div className="flex flex-col gap-3 p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span className="break-words">{a.name}</span><Badge tone={st.tone}>{tv(st.label)}</Badge><Badge>{OWNERSHIP[a.ownership]}</Badge></p>
                                            <p className="text-xs text-(--cms-muted)">{a.asset_code}{a.make ? ` · ${a.make}${a.model ? ` ${a.model}` : ''}` : ''}{a.registration_no ? ` · ${a.registration_no}` : ''}</p>
                                        </div>
                                        <button type="button" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)} className="text-xs font-semibold text-primary hover:underline dark:text-(--cms-accent-text)">{open === a.id ? tr('common:shared.hideDetails') : tr('assets:AssetsRegisterCom.viewDetails')}</button>
                                    </div>
                                    <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.project')}</dt><dd className="font-semibold">{a.deployment?.project_name ?? '—'}</dd></div>
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.hourMeter')}</dt><dd className="font-semibold tabular-nums">{a.hour_meter}</dd></div>
                                        <div className="col-span-2"><dt className="text-(--cms-muted)">{tr('common:shared.rate')}</dt><dd className="font-semibold">{rateText(a, caps.finance)}</dd></div>
                                    </dl>
                                    <div className="flex flex-wrap gap-2">
                                        {caps.register && a.status !== 'retired' && <Button text={tr('common:shared.edit')} variant="secondary" icon={FiEdit2} onClick={() => setDialog({ kind: 'form', editing: a })} />}
                                        {caps.deploy && a.status === 'available' && <Button text={tr('assets:AssetsRegisterCom.deployToProject')} variant="primary" onClick={() => setDialog({ kind: 'deploy', asset: a })} />}
                                        {caps.deploy && a.deployment && <Button text={tr('assets:AssetsRegisterCom.returnFromProject')} variant="secondary" onClick={() => setDialog({ kind: 'return', asset: a })} />}
                                    </div>
                                </div>
                                {open === a.id && <AssetHistory assetId={a.id} version={version} />}
                            </li>
                        );
                    })}
                </ul>
            )}
            {dialog?.kind === 'form' && <AssetFormDialog editing={dialog.editing} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'deploy' && <DeployDialog asset={dialog.asset} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'return' && <ReturnDialog asset={dialog.asset} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
        </div>
    );
};

export default AssetsRegisterCom;
