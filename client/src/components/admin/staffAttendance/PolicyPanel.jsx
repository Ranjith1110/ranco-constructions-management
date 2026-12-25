import { useState } from 'react';
import Button from '../../common/Button';
import Input from '../../common/Input';
import { EmptyPanel, ErrorNotice, FormError } from '../../common/projects/projectUi';
import { messageOf, useResource } from '../../common/projects/projectHooks';
import { WEEKDAY_NAMES, longDate } from '../../common/attendance/attendanceFormat';
import { staffApi } from './staffApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Offs = ({ initial, onSaved }) => {
    useLanguage();
    const [days, setDays] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);
    const dirty = JSON.stringify([...days].sort()) !== JSON.stringify([...initial].sort());
    const toggle = (d) => { setDone(false); setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d])); };
    const save = async () => {
        setBusy(true); setError(''); setDone(false);
        try { await staffApi.setWeeklyOffs([...days].sort()); setDone(true); onSaved(); } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    return (
        <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('attendance:PolicyPanel.weeklyOffs')}</h3>
            <p className="text-xs text-(--cms-muted)">{tr('attendance:PolicyPanel.noneAreAssumedChooseThe')}</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label={tr('attendance:PolicyPanel.weeklyOffDays')}>
                {WEEKDAY_NAMES.map((name, d) => <label key={name} className="flex items-center gap-1.5 rounded-lg border border-(--cms-line) px-2.5 py-2 text-[13px] font-medium"><input type="checkbox" checked={days.includes(d)} onChange={() => toggle(d)} />{tv(name)}</label>)}
            </div>
            <FormError message={error} />
            {done && <p role="status" className="text-[13px] font-medium text-(--cms-success)">{tr('attendance:PolicyPanel.weeklyOffsSaved')}</p>}
            <div><Button text={busy ? tr('common:shared.saving') : tr('attendance:PolicyPanel.saveWeeklyOffs')} variant="primary" onClick={save} disabled={busy || !dirty} /></div>
        </div>
    );
};

const PolicyPanel = () => {
    useLanguage();
    const { data, error, reload } = useResource((signal) => staffApi.policy(signal), []);
    const [holiday, setHoliday] = useState({ date: '', name: '' });
    const [busy, setBusy] = useState(false);
    const [formError, setFormError] = useState('');
    const add = async (event) => {
        event.preventDefault();
        setBusy(true); setFormError('');
        try { await staffApi.addHoliday(holiday); setHoliday({ date: '', name: '' }); reload(); } catch (err) { setFormError(messageOf(err)); }
        setBusy(false);
    };
    const remove = async (id) => { setFormError(''); try { await staffApi.removeHoliday(id); reload(); } catch (err) { setFormError(messageOf(err)); } };
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (!data) return <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p>;
    return (
        <div className="flex flex-col gap-5">
            <Offs key={JSON.stringify(data.weekly_off_days)} initial={data.weekly_off_days} onSaved={reload} />
            <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('attendance:PolicyPanel.holidays')}</h3>
                <form onSubmit={add} noValidate className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end">
                    <Input label={tr('common:shared.date')} type="date" required value={holiday.date} onChange={(e) => setHoliday({ ...holiday, date: e.target.value })} />
                    <Input label={tr('common:shared.name')} required maxLength={120} value={holiday.name} onChange={(e) => setHoliday({ ...holiday, name: e.target.value })} />
                    <Button text={busy ? tr('attendance:PolicyPanel.adding') : tr('attendance:PolicyPanel.addHoliday')} variant="primary" type="submit" disabled={busy || !holiday.date || !holiday.name.trim()} />
                </form>
                <FormError message={formError} />
                {data.holidays.length === 0 ? <EmptyPanel title={tr('attendance:PolicyPanel.noHolidaysSet')}>{tr('attendance:PolicyPanel.holidaysYouAddAreShown')}</EmptyPanel> : (
                    <ul className="m-0 grid list-none gap-2 p-0">
                        {data.holidays.map((h) => <li key={h.id} className="flex items-center justify-between gap-2 rounded-lg border border-(--cms-line) p-3 text-[13px]"><span className="min-w-0 break-words"><strong>{longDate(h.date)}</strong> · {h.name}</span><Button text={tr('common:shared.remove')} variant="secondary" onClick={() => remove(h.id)} /></li>)}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default PolicyPanel;
