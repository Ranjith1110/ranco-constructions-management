import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import {
    PRIORITIES, PROJECTS, TYPES, VENDORS, availableAt, field, findById, lineQuantity, lineTotal, makeLine, makeRecord,
    matches, money, nameOf, projectName, quantity, receiptTotal, saveRecord, statusColumn, textMatches, validateRecord,
} from './inventoryModel';
import { Action, Badge, DataTable, Details, Dialog, ErrorNotice, Filters, NotesField, SelectField, Summary } from './InventoryUI';

const statusOptions = ['Draft', 'Pending', 'Approved', 'Rejected'];
const kindName = { receipt: 'Receipt', issue: 'Issue', transfer: 'Transfer' };
const typeOptions = Object.entries(TYPES).map(([id, name]) => ({ id, name }));
const materialName = (inventory, id) => nameOf(inventory.materials, id);
const materialUnit = (inventory, id) => findById(inventory.materials, id)?.unit ?? '—';
const activeOptions = (items, selected) => items.filter((item) => item.active || item.id === selected);

export function RecordDetails({ record, inventory }) {
    const receipt = record.type === 'receipt';
    const issue = record.type === 'issue';
    const columns = [
        field('name', 'Material'), field('unit', 'Unit'),
        ...(receipt ? [
            field('ordered', 'Ordered', { numeric: true }), field('received', 'Received', { numeric: true }),
            field('accepted', 'Accepted', { numeric: true }), field('rejected', 'Rejected', { numeric: true }),
            field('cost', 'Unit Cost', { numeric: true, render: (line) => money(line.cost) }),
            field('total', 'Total Amount', { numeric: true, render: (line) => money(lineTotal(line)) }),
        ] : [
            ...(issue ? [field('required', 'Required', { numeric: true })] : []),
            field('quantity', issue ? 'Issued Quantity' : 'Transfer Quantity', { numeric: true }),
        ]),
    ];
    return (
        <>
            <Details fields={[
                ['Transaction number', record.id], ['Type', TYPES[record.type]], ['Date', record.date],
                ['Project', projectName(record.projectId)], ['Priority', <Badge value={record.priority} />],
                [receipt ? 'Received by' : 'Requested by', record.requestedBy || '—'],
                ...(receipt ? [
                    ['Vendor', nameOf(VENDORS, record.vendorId)], ['PO reference', record.po || '—'],
                    ['Receiving location', nameOf(inventory.locations, record.destinationId)],
                    ['Delivery challan', record.challan || '—'], ['Invoice reference', record.invoice || '—'],
                ] : [
                    ['Source location', nameOf(inventory.locations, record.sourceId)],
                    issue ? ['Issued to', record.issuedTo || '—'] : ['Destination', nameOf(inventory.locations, record.destinationId)],
                    [issue ? 'Purpose of issue' : 'Transfer reason', record.reason || '—'],
                ]),
                ['Remarks', record.remarks || '—'], ['Status', <Badge value={record.status} />],
            ]} />
            <DataTable label="Material lines" columns={columns} rows={record.lines.map((line, index) => ({
                ...line, id: index, name: materialName(inventory, line.materialId), unit: materialUnit(inventory, line.materialId),
                total: receipt ? lineTotal(line) : lineQuantity(record, line),
            }))} />
            {receipt && <p className="text-right font-semibold">Accepted material value · {money(receiptTotal(record))}</p>}
        </>
    );
}

function RecordEditor({ initial, inventory, stock, onSave, onClose }) {
    const [record, setRecord] = useState(() => ({
        ...initial, lines: initial.lines.map((line) => ({ ...makeLine(), ...line })),
    }));
    const [preview, setPreview] = useState(false);
    const [error, setError] = useState('');
    const receipt = record.type === 'receipt';
    const issue = record.type === 'issue';
    const transfer = record.type === 'transfer';
    const name = kindName[record.type];
    const change = (key, value) => setRecord((current) => ({ ...current, [key]: value }));
    const text = (key, label, props = {}) => (
        <Input label={label} value={record[key] ?? ''} onChange={(event) => change(key, event.target.value)} {...props} />
    );
    const pick = (key, label, options, onChange = (value) => change(key, value)) => (
        <SelectField label={label} value={record[key]} required options={options} onChange={onChange} />
    );
    const chooseDestination = (id) => {
        setRecord((current) => ({
            ...current, destinationId: id,
            ...(transfer ? { projectId: findById(inventory.locations, id)?.projectId ?? '' } : {}),
        }));
    };
    const updateLine = (key, values) => setRecord((current) => ({
        ...current, lines: current.lines.map((line) => line.key === key ? { ...line, ...values } : line),
    }));
    const numberInput = (line, key, label, min = 0) => (
        <Input label={label} type="number" min={min} step={key === 'cost' ? '0.01' : '0.001'}
            value={line[key]} required onChange={(event) => updateLine(line.key, { [key]: event.target.value })} />
    );
    const save = (status) => setError(onSave(record, status) ?? '');
    const showPreview = () => {
        const validation = validateRecord(record, inventory);
        setError(validation);
        if (!validation) setPreview(true);
    };

    if (preview) return (
        <>
            <h3>Review {name.toLowerCase()}</h3>
            <RecordDetails record={record} inventory={inventory} />
            <ErrorNotice text={error} />
            <div className="flex flex-wrap justify-end gap-2">
                <Button text="Back to form" variant="secondary" onClick={() => { setPreview(false); setError(''); }} />
                <Button text="Submit for approval" onClick={() => save('Pending')} />
            </div>
        </>
    );

    return (
        <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => { event.preventDefault(); showPreview(); }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Input label={name + ' number'} value={record.id} readOnly />
                {text('date', name + ' date', { type: 'date', required: true })}
                {receipt && text('po', 'Purchase order reference', { required: true, placeholder: 'PO-1081' })}
                {receipt && pick('vendorId', 'Vendor', VENDORS)}
                {!transfer && pick('projectId', 'Project', PROJECTS)}
                {!receipt && pick('sourceId', issue ? 'Source warehouse' : 'Source location', activeOptions(inventory.locations, record.sourceId).filter((item) => item.id !== record.destinationId))}
                {!issue && pick('destinationId', receipt ? 'Receiving location' : 'Destination location',
                    activeOptions(inventory.locations, record.destinationId).filter((item) => item.id !== record.sourceId), chooseDestination)}
                {receipt && text('challan', 'Delivery challan number')}
                {receipt && text('invoice', 'Invoice reference')}
                {text('requestedBy', receipt ? 'Received by' : 'Requested by', { required: true })}
                {issue && text('issuedTo', 'Issued to', { required: true })}
                {!receipt && text('reason', issue ? 'Purpose of issue' : 'Transfer reason', { required: true })}
                {pick('priority', 'Priority', PRIORITIES)}
                <NotesField label="Remarks" value={record.remarks} onChange={(value) => change('remarks', value)} />
            </div>
            <section className="grid min-w-0 gap-2" aria-label="Material lines">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3>Material lines</h3>
                    <Button text="Add material row" icon="FiPlus" variant="secondary" onClick={() => {
                        const line = makeLine();
                        setRecord((current) => ({ ...current, lines: [...current.lines, line] }));
                    }} />
                </div>
                {record.lines.map((line, index) => (
                    <fieldset key={line.key} className="min-w-0 rounded-lg border border-[var(--cms-line)] p-3">
                        <legend className="px-1 text-xs font-semibold">Material {index + 1}</legend>
                        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <SelectField label="Material name" required value={line.materialId} options={activeOptions(inventory.materials, line.materialId)}
                                onChange={(materialId) => updateLine(line.key, {
                                    materialId, ...(receipt ? { cost: findById(inventory.materials, materialId)?.cost ?? '' } : {}),
                                })} />
                            <Input label="Unit" value={materialUnit(inventory, line.materialId)} readOnly />
                            {receipt ? (
                                <>
                                    {numberInput(line, 'ordered', 'Ordered quantity', 0.001)}
                                    {numberInput(line, 'received', 'Received quantity', 0.001)}
                                    {numberInput(line, 'accepted', 'Accepted quantity')}
                                    {numberInput(line, 'rejected', 'Rejected quantity')}
                                    {numberInput(line, 'cost', 'Unit cost (₹)')}
                                    <Input label="Total amount" value={money(lineTotal(line))} readOnly />
                                </>
                            ) : (
                                <>
                                    <Input label="Available stock" value={line.materialId && record.sourceId ? quantity(availableAt(stock, line.materialId, record.sourceId)) : '—'} readOnly />
                                    {issue && numberInput(line, 'required', 'Required quantity', 0.001)}
                                    {numberInput(line, 'quantity', issue ? 'Issued quantity' : 'Transfer quantity', 0.001)}
                                </>
                            )}
                        </div>
                        {record.lines.length > 1 && (
                            <div className="mt-2 flex justify-end">
                                <Action label={'Remove material ' + (index + 1)} danger onClick={() => setRecord((current) => ({
                                    ...current, lines: current.lines.filter((item) => item.key !== line.key),
                                }))} />
                            </div>
                        )}
                    </fieldset>
                ))}
                {receipt && <p className="text-right font-semibold">Accepted material value · {money(receiptTotal(record))}</p>}
            </section>
            <ErrorNotice text={error} />
            <div className="flex flex-wrap justify-end gap-2">
                <Button text="Cancel" variant="secondary" onClick={onClose} />
                <Button text="Save draft" variant="secondary" onClick={() => save('Draft')} />
                <Button text="Preview" type="submit" />
            </div>
        </form>
    );
}

const receiptColumns = [
    field('id', 'Receipt Number'), field('date', 'Received Date'), field('po', 'Purchase Order Reference'),
    field('vendor', 'Supplier / Vendor'), field('project', 'Project'), field('destination', 'Receiving Location'),
    field('items', 'Total Items', { numeric: true }), field('requestedBy', 'Received By'), statusColumn(),
];
const movementColumns = [
    field('id', 'Transaction Number'), field('typeName', 'Transaction Type'), field('date', 'Transaction Date'),
    field('items', 'Material / Item Count', { numeric: true }), field('source', 'Source Location'),
    field('destination', 'Destination / Project'), field('requestedBy', 'Requested By'), field('reviewer', 'Approved By'), statusColumn(),
];

export default function InventoryRecords({ receipt, inventory, stock, update }) {
    const [filters, setFilters] = useState({});
    const [dialog, setDialog] = useState(null);
    const [notice, setNotice] = useState('');
    const records = inventory.records.filter((record) => receipt === (record.type === 'receipt'));
    const pending = records.filter((record) => record.status === 'Pending').length;
    const complete = records.filter((record) => record.status === 'Approved');
    const cards = receipt ? [
        ['Total Receipts', records.length],
        ['Materials Received', new Set(complete.flatMap((record) => record.lines.filter((line) => lineQuantity(record, line) > 0).map((line) => line.materialId))).size],
        ['Pending Receipts', pending], ['Completed Receipts', complete.length],
    ] : [
        ['Total Issues', records.filter((record) => record.type === 'issue').length],
        ['Total Transfers', records.filter((record) => record.type === 'transfer').length],
        ['Pending Transactions', pending], ['Completed Transactions', complete.length],
    ];
    const rows = [...records].reverse().map((record) => ({
        ...record, typeName: TYPES[record.type], items: record.lines.filter((line) => line.materialId).length,
        project: projectName(record.projectId), vendor: nameOf(VENDORS, record.vendorId),
        source: nameOf(inventory.locations, record.sourceId),
        destination: record.destinationId ? nameOf(inventory.locations, record.destinationId) : projectName(record.projectId),
        reviewer: record.status === 'Approved' ? record.reviewer : '—',
    })).filter((row) =>
        textMatches(filters.query, row.id, row.vendor, row.po, row.requestedBy, row.source, row.destination)
        && matches(filters.status, row.status) && matches(filters.type, row.type)
    );
    const columns = [...(receipt ? receiptColumns : movementColumns), {
        key: 'actions', heading: 'Actions', render: (row) => (
            <div className="flex items-center">
                <Action label="View" onClick={() => setDialog({ mode: 'view', record: row })} />
                {row.status === 'Draft' && <Action label="Edit draft" onClick={() => setDialog({ mode: 'edit', record: row })} />}
            </div>
        ),
    }];
    const schema = [['query', receipt ? 'Search receipts' : 'Search transactions'], ['status', 'Status', statusOptions]];
    if (!receipt) schema.push(['type', 'Transaction type', typeOptions.filter((option) => option.id !== 'receipt')]);
    const close = () => setDialog(null);
    const openForm = (type) => setDialog({ mode: 'edit', record: makeRecord(type, inventory.records) });

    function save(record, status) {
        const result = saveRecord(inventory, record, status);
        if (result.error) return result.error;
        update(result.inventory);
        setNotice(record.id + (status === 'Draft' ? ' saved as a draft.' : ' submitted for approval.'));
        close();
    }

    return (
        <div className="grid min-w-0 gap-3">
            <Summary cards={cards} />
            {notice && <p role="status" className="text-sm text-(--cms-success)">{notice}</p>}
            <DataTable
                label={receipt ? 'Material receipts' : 'Material issues and stock transfers'}
                columns={columns} rows={rows} viewKey={JSON.stringify(filters)}
                controls={<>
                    <Filters schema={schema} values={filters} onChange={(key, value) => setFilters((current) => ({ ...current, [key]: value }))} />
                    <div className="flex flex-wrap gap-2">
                        {receipt ? <Button text="Create receipt" icon="FiPlus" onClick={() => openForm('receipt')} /> : (
                            <>
                                <Button text="New material issue" icon="FiPlus" onClick={() => openForm('issue')} />
                                <Button text="New stock transfer" icon="FiPlus" variant="secondary" onClick={() => openForm('transfer')} />
                            </>
                        )}
                    </div>
                </>}
            />
            {dialog && (
                <Dialog
                    title={dialog.mode === 'view' ? TYPES[dialog.record.type] + ' · ' + dialog.record.id
                        : (findById(inventory.records, dialog.record.id) ? 'Edit draft · ' : 'Create · ') + TYPES[dialog.record.type]}
                    onClose={close} wide
                >
                    {dialog.mode === 'view'
                        ? <RecordDetails record={dialog.record} inventory={inventory} />
                        : <RecordEditor initial={dialog.record} inventory={inventory} stock={stock} onSave={save} onClose={close} />}
                </Dialog>
            )}
        </div>
    );
}
