import { useState } from 'react';
import Button from '../common/Button';
import Input from '../common/Input';
import { companyApi } from './superAdminApi';
import { tr, useLanguage } from '../../i18n';

const brandingBadge = (c) => ({ on: c.customized, text: c.customized ? tr('superAdmin:CompanyPicker.customBranding') : tr('superAdmin:CompanyPicker.defaultBranding') });

/**
 * Searchable list of companies with a status badge. Adding a company (name only) is offered when `onCreated` is given;
 * `avatar` renders something before each name.
 */
const CompanyPicker = ({ companies, selected, onSelect, onCreated, badge = brandingBadge, avatar }) => {
    useLanguage();
    const [search, setSearch] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const shown = companies.filter((c) => c.name.toLowerCase().includes(search.trim().toLowerCase()));

    const add = async (event) => {
        event.preventDefault();
        if (busy || !name.trim()) return;
        setBusy(true);
        setError('');
        try {
            const { company } = await companyApi.create(name);
            setName('');
            setSearch('');
            await onCreated(company);
        } catch (e) {
            setError(e.message);
        }
        setBusy(false);
    };

    return (
        <section className="cms-panel flex flex-col gap-3 p-4" aria-label={tr('superAdmin:CompanyPicker.companySelection')}>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <Input label={tr('superAdmin:CompanyPicker.findACompany')} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('superAdmin:CompanyPicker.searchByName')} />
                {onCreated && <form onSubmit={add} className="flex items-end gap-2">
                    <Input label={tr('superAdmin:CompanyPicker.addACompany')} className="flex-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder={tr('superAdmin:CompanyPicker.companyName')} error={error} />
                    <Button text={busy ? tr('superAdmin:CompanyPicker.adding') : tr('common:shared.add')} type="submit" variant="secondary" disabled={busy || name.trim().length < 2} />
                </form>}
            </div>
            <ul className="m-0 flex max-h-56 list-none flex-col gap-1 overflow-y-auto p-0">
                {shown.map((c) => (
                    <li key={c.id}>
                        <button type="button" aria-pressed={selected === c.id} onClick={() => onSelect(c.id)}
                            className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-start ${selected === c.id ? 'border-(--cms-accent) bg-(--cms-selection)' : 'border-(--cms-line) hover:bg-(--cms-hover)'}`}>
                            <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-(--cms-ink)">{avatar?.(c)}<span>{c.name}<span className="ms-2 text-xs font-medium text-(--cms-muted)">{c.users} {c.users === 1 ? 'user' : 'users'}{c.data_access ? ' · business data' : ''}</span></span></span>
                            <span className="cms-badge" data-tone={badge(c).on ? 'success' : undefined}>{badge(c).text}</span>
                        </button>
                    </li>
                ))}
                {!shown.length && <li className="px-3 py-2 text-[13px] text-(--cms-muted)">{tr('superAdmin:CompanyPicker.noCompanyMatches')}</li>}
            </ul>
        </section>
    );
};

export default CompanyPicker;
