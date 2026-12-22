import { useRef, useState } from 'react';
import { FiFileText, FiUploadCloud, FiX } from 'react-icons/fi';
import Button from '../Button';
import { leadApi } from './leadApi';
import { saveBlob } from './downloadBlob';

const STATUS_LABEL = { valid: 'Ready', duplicate: 'Duplicate – skipped', invalid: 'Invalid – skipped' };
const STATUS_TONE = { valid: 'text-(--cms-success)', duplicate: 'text-(--cms-warning)', invalid: 'text-(--cms-danger)' };

// Two-step CSV import: choose a file -> preview (nothing is saved) -> confirm. Duplicates and invalid rows are never written.
const ImportLeadsDialog = ({ onClose, onImported }) => {
    const input = useRef(null);
    const [file, setFile] = useState(null);
    const [preview, setPreview] = useState(null);
    const [result, setResult] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const choose = async (event) => {
        const picked = event.target.files?.[0];
        event.target.value = '';
        if (!picked) return;
        setFile(picked); setPreview(null); setResult(null); setError('');
        if (!/\.csv$/i.test(picked.name)) { setError('Choose a .csv file.'); return; }
        if (picked.size > 5 * 1024 * 1024) { setError('The file is larger than 5 MB.'); return; }
        setBusy(true);
        try { setPreview(await leadApi.importCsv(picked, false)); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
    };

    const confirm = async () => {
        if (busy || !file) return;
        setBusy(true); setError('');
        try {
            const done = await leadApi.importCsv(file, true);
            setResult(done); setPreview(null);
            onImported?.(done.summary.imported);
        } catch (failure) { setError(failure.message); } finally { setBusy(false); }
    };

    const template = async () => {
        try { saveBlob(await leadApi.templateBlob(), 'lead-import-template.csv'); } catch (failure) { setError(failure.message); }
    };

    const shown = result ?? preview;
    const summary = shown?.summary;
    const skippedRows = (shown?.rows ?? []).filter((r) => r.status !== 'valid');

    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby="import-leads-title" className="cms-dialog relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden p-4">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 id="import-leads-title" className="text-xl font-semibold text-(--cms-ink)">Import leads</h2>
                        <p className="mt-1 max-w-md text-xs text-(--cms-muted)">Upload a CSV with a Name and a Phone or Email on every row (up to 2,000 rows, 5 MB). You see a preview first. Existing leads are never changed; rows whose phone or email already exists are skipped.</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="text-(--cms-muted) hover:text-(--cms-ink)"><FiX size={20} /></button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
                    {!result && (
                        <>
                            <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" onChange={choose} aria-label="CSV file" />
                            <button type="button" onClick={() => input.current?.click()} disabled={busy} className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-(--cms-selection) py-8 transition-colors hover:bg-(--cms-selection) dark:border-(--cms-accent)/50 dark:hover:bg-(--cms-selection)0/20">
                                <FiFileText size={24} className="text-(--cms-accent-text)" />
                                <span className="text-[14px] font-bold text-(--cms-ink)">{file ? file.name : 'Choose a CSV file'}</span>
                                <span className="text-xs font-medium text-(--cms-muted)">Columns: Name, Phone, Email, Company, Location, Project Type, Budget, Source, Priority, Requirement</span>
                            </button>
                            <button type="button" onClick={template} className="self-start text-left text-xs font-bold text-(--cms-warning) hover:underline">Download a sample CSV</button>
                        </>
                    )}

                    {busy && <p className="text-[13px] text-(--cms-muted)" role="status">Working…</p>}
                    {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}

                    {summary && (
                        <div role="status" className="flex flex-col gap-3">
                            <p className="text-[13px] font-semibold text-(--cms-ink)">
                                {result ? `Imported ${summary.imported} lead${summary.imported === 1 ? '' : 's'}.` : `${summary.valid} of ${summary.total} rows are ready to import.`}
                                {' '}{summary.duplicates} duplicate{summary.duplicates === 1 ? '' : 's'} and {summary.invalid} invalid row{summary.invalid === 1 ? '' : 's'} {result ? 'were skipped' : 'will be skipped'}.
                            </p>
                            {shown.unknown_columns?.length > 0 && <p className="text-xs text-(--cms-muted)">Ignored columns: {shown.unknown_columns.join(', ')}</p>}
                            {skippedRows.length > 0 && (
                                <div className="cms-panel overflow-x-auto">
                                    <table className="w-full text-left text-xs">
                                        <thead><tr className="text-(--cms-muted)"><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Result</th></tr></thead>
                                        <tbody>
                                            {skippedRows.map((r) => (
                                                <tr key={r.line} className="border-t border-(--cms-line)">
                                                    <td className="px-3 py-2 tabular-nums">{r.line}</td>
                                                    <td className="px-3 py-2">{r.name ?? '—'}</td>
                                                    <td className={`px-3 py-2 ${STATUS_TONE[r.status]}`}>{STATUS_LABEL[r.status]}{r.errors?.length ? `: ${r.errors.join('; ')}` : ''}{r.duplicate_of ? ` (${r.duplicate_of})` : ''}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div className="mt-4 flex justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text={result ? 'Done' : 'Cancel'} variant="secondary" onClick={onClose} />
                    {!result && (
                        <button className="cms-button" type="button" disabled={busy || !preview || preview.summary.valid === 0} onClick={confirm}>
                            <FiUploadCloud size={14} /> {preview ? `Import ${preview.summary.valid} lead${preview.summary.valid === 1 ? '' : 's'}` : 'Import'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default ImportLeadsDialog;
