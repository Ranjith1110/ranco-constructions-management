export const TYPES = {
    receipt: 'Material Receipt',
    issue: 'Material Issue',
    transfer: 'Stock Transfer',
};

export const PROJECTS = [
    { id: 'P-01', name: 'School construction' },
    { id: 'P-02', name: 'Villa Construction' },
    { id: 'P-03', name: 'Meera Home' },
];

export const VENDORS = [
    { id: 'V-01', name: 'Sri Balaji Building Materials' },
    { id: 'V-02', name: 'Kaveri Steel Traders' },
    { id: 'V-03', name: 'Southline Electrical Supplies' },
];

export const CATEGORIES = ['Cement & chemicals', 'Steel', 'Aggregates & sand', 'Masonry', 'Plumbing', 'Electrical', 'Formwork'];
export const UNITS = ['Bags', 'Kg', 'Tonnes', 'Cubic Metres', 'Metres', 'Pieces', 'Litres'];
export const LOCATION_TYPES = ['Central Warehouse', 'Project Site', 'Storage Yard', 'Site Store'];
export const PRIORITIES = ['Normal', 'High', 'Urgent'];

const materials = [
    ['CEM-053', 'OPC 53 Grade Cement', 'Cement & chemicals', '50 kg bags for structural concrete', 'Bags', 50, 100, 390],
    ['STL-012', 'TMT Steel Bars – 12mm', 'Steel', 'Fe 500D reinforcement bars', 'Tonnes', 2, 4, 56500],
    ['STL-016', 'TMT Steel Bars – 16mm', 'Steel', 'Fe 500D bars for columns and beams', 'Tonnes', 2, 4, 57200],
    ['SND-001', 'M-Sand', 'Aggregates & sand', 'Manufactured sand for concrete', 'Cubic Metres', 8, 15, 1480],
    ['SND-002', 'River Sand', 'Aggregates & sand', 'Screened sand for plaster', 'Cubic Metres', 5, 10, 2200],
    ['AGG-020', 'Concrete Aggregates', 'Aggregates & sand', '20 mm crushed granite', 'Cubic Metres', 8, 16, 1320],
    ['BRK-001', 'Fly Ash Bricks', 'Masonry', '230 × 110 × 75 mm', 'Pieces', 500, 1000, 8.5],
    ['BLK-001', 'AAC Blocks', 'Masonry', '600 × 200 × 150 mm', 'Pieces', 100, 250, 63],
    ['STL-021', 'Binding Wire', 'Steel', '18 gauge annealed wire', 'Kg', 20, 45, 82],
    ['PVC-110', 'PVC Pipes', 'Plumbing', '110 mm drainage pipe', 'Metres', 25, 50, 240],
    ['ELC-004', 'Electrical Cables', 'Electrical', '4 mm² copper cable', 'Metres', 60, 120, 68],
    ['PLY-018', 'Plywood Sheets', 'Formwork', '18 mm film-faced shuttering board', 'Pieces', 20, 40, 1680],
    ['WPC-001', 'Waterproofing Chemicals', 'Cement & chemicals', 'Liquid waterproofing admixture', 'Litres', 15, 30, 185],
].map(([id, name, category, description, unit, minimum, reorder, cost]) => ({
    id, code: id, name, category, description, unit, minimum, reorder, cost, active: true,
}));

const locations = [
    ['WH-01', 'Central Warehouse', 'Central Warehouse', '', 'SIDCO Estate, Coimbatore', 'Naveen Kumar', '9840012460', '420 m² covered storage'],
    ['ST-01', 'School Site Store', 'Site Store', 'P-01', 'School site, Avinashi Road', 'Ranjith Kumar', '9840012461', '85 m² covered storage'],
    ['YD-01', 'North Storage Yard', 'Storage Yard', '', 'Sathy Road, Coimbatore', 'Arun Prakash', '9840012462', '260 m² open yard'],
    ['PS-01', 'Villa Project Site', 'Project Site', 'P-02', 'Kalapatti, Coimbatore', 'Meera Devi', '9840012463', '60 m² covered storage'],
].map(([id, name, type, projectId, address, contact, phone, capacity]) => ({
    id, code: id, name, type, projectId, address, contact, phone, capacity, active: true,
}));

// Opening quantities are available stock. Reservations are tracked separately.
const opening = [
    ['CEM-053', 'WH-01', 320, 30], ['STL-012', 'WH-01', 12.5, 2], ['STL-016', 'WH-01', 1.5, 0.5],
    ['SND-001', 'YD-01', 28, 5], ['SND-002', 'YD-01', 0, 0], ['AGG-020', 'YD-01', 36, 8],
    ['BRK-001', 'YD-01', 1800, 250], ['BLK-001', 'ST-01', 90, 20], ['STL-021', 'WH-01', 55, 10],
    ['PVC-110', 'ST-01', 70, 12], ['ELC-004', 'WH-01', 240, 30], ['PLY-018', 'WH-01', 42, 6],
    ['WPC-001', 'PS-01', 0, 6], ['CEM-053', 'ST-01', 76, 12], ['STL-012', 'PS-01', 4, 1],
];

const serviceFields = { remarks: '', priority: 'Normal', challan: '', invoice: '' };
const receiptLine = (materialId, ordered, received, accepted, cost) => ({
    materialId, ordered, received, accepted, rejected: received - accepted, cost,
});
const approved = (date) => ({ status: 'Approved', reviewer: 'Naveen Kumar', decisionDate: date });
const records = [
    { ...serviceFields, id: 'MR-001', type: 'receipt', date: '2026-11-19', vendorId: 'V-01', projectId: 'P-01', destinationId: 'WH-01', po: 'PO-1042', challan: 'DC-729', invoice: 'INV-781', requestedBy: 'Arun Prakash', lines: [receiptLine('CEM-053', 100, 100, 96, 385)], ...approved('2026-11-19') },
    { ...serviceFields, id: 'MI-001', type: 'issue', date: '2026-11-21', sourceId: 'WH-01', projectId: 'P-01', requestedBy: 'Ranjith Kumar', issuedTo: 'School site crew', reason: 'Foundation slab pour', lines: [{ materialId: 'CEM-053', required: 40, quantity: 40 }], ...approved('2026-11-21') },
    { ...serviceFields, id: 'ST-001', type: 'transfer', date: '2026-11-23', sourceId: 'YD-01', destinationId: 'PS-01', projectId: 'P-02', requestedBy: 'Meera Devi', reason: 'Masonry stage supplies', lines: [{ materialId: 'BRK-001', quantity: 450 }], ...approved('2026-11-23') },
    { ...serviceFields, id: 'MR-002', type: 'receipt', date: '2026-11-25', vendorId: 'V-02', projectId: 'P-01', destinationId: 'WH-01', po: 'PO-1058', requestedBy: 'Arun Prakash', status: 'Pending', priority: 'High', lines: [receiptLine('STL-016', 5, 5, 5, 56900)] },
    { ...serviceFields, id: 'MI-002', type: 'issue', date: '2026-11-26', sourceId: 'WH-01', projectId: 'P-02', requestedBy: 'Meera Devi', issuedTo: 'Villa site crew', reason: 'Electrical rough-in', status: 'Pending', priority: 'Urgent', lines: [{ materialId: 'ELC-004', required: 80, quantity: 80 }] },
    { ...serviceFields, id: 'ST-002', type: 'transfer', date: '2026-11-27', sourceId: 'WH-01', destinationId: 'ST-01', projectId: 'P-01', requestedBy: 'Ranjith Kumar', reason: 'Temporary staging for slab pour', status: 'Rejected', reviewer: 'Naveen Kumar', decisionDate: '2026-11-27', rejectionReason: 'Receiving store was at capacity.', lines: [{ materialId: 'CEM-053', quantity: 30 }] },
    { ...serviceFields, id: 'MR-003', type: 'receipt', date: '2026-11-28', vendorId: 'V-03', projectId: 'P-02', destinationId: 'PS-01', po: 'PO-1077', requestedBy: 'Meera Devi', status: 'Draft', lines: [receiptLine('ELC-004', 120, 120, 120, 67)] },
];

export const initialInventory = { materials, locations, records };
export const findById = (items, id) => items.find((item) => item.id === id);
export const nameOf = (items, id) => findById(items, id)?.name ?? '—';
export const projectName = (id) => id ? nameOf(PROJECTS, id) : 'All projects';
export const dateToday = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const moneyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const numberFormatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
export const money = (value) => moneyFormatter.format(value);
export const quantity = (value) => numberFormatter.format(value);
const round = (value) => Math.round(value * 1000) / 1000;
const stockKey = (materialId, locationId) => materialId + ':' + locationId;
export const lineQuantity = (record, line) => Number(record.type === 'receipt' ? line.accepted : line.quantity);
export const lineTotal = (line) => Math.round(Number(line.accepted) * Number(line.cost) * 100) / 100;
export const receiptTotal = (record) => record.lines.reduce((total, line) => total + lineTotal(line), 0);

export function getStock(inventory) {
    const rows = new Map();
    const apply = (materialId, locationId, delta, reserved = 0, movement) => {
        const id = stockKey(materialId, locationId);
        const row = rows.get(id) ?? { id, materialId, locationId, available: 0, reserved: 0, history: [] };
        rows.set(id, {
            ...row, reserved, available: round(row.available + delta),
            history: [...row.history, { ...movement, delta, balance: round(row.available + delta) }],
        });
    };
    for (const [materialId, locationId, available, reserved] of opening) {
        apply(materialId, locationId, available, reserved, { id: 'opening', date: '2026-11-18', type: 'Opening balance' });
    }
    // Approved records are posted in decision order. Each record contributes exactly once.
    const posted = inventory.records.filter((record) => record.status === 'Approved')
        .sort((a, b) => (a.postedAt ?? a.decisionDate).localeCompare(b.postedAt ?? b.decisionDate));
    for (const record of posted) {
        for (const line of record.lines) {
            const delta = lineQuantity(record, line);
            const movement = { id: record.id, date: record.decisionDate, type: TYPES[record.type] };
            for (const [locationId, change] of [[record.sourceId, -delta], [record.destinationId, delta]]) {
                if (locationId && change) {
                    apply(line.materialId, locationId, change, rows.get(stockKey(line.materialId, locationId))?.reserved, movement);
                }
            }
        }
    }
    return [...rows.values()].flatMap((row) => {
        const material = findById(inventory.materials, row.materialId);
        const location = findById(inventory.locations, row.locationId);
        if (!material || !location) return [];
        const status = row.available === 0 ? 'Out of Stock' : row.available <= material.minimum ? 'Low Stock' : 'In Stock';
        return [{ ...row, material, location, status, value: Math.round((row.available + row.reserved) * material.cost * 100) / 100 }];
    });
}

export function availableAt(stock, materialId, locationId) {
    return stock.find((row) => row.materialId === materialId && row.locationId === locationId)?.available ?? 0;
}

export function makeRecord(type, records) {
    const prefix = { receipt: 'MR', issue: 'MI', transfer: 'ST' }[type];
    const last = Math.max(0, ...records.filter((record) => record.type === type).map((record) => Number(record.id.split('-')[1])));
    return {
        ...serviceFields, id: prefix + '-' + String(last + 1).padStart(3, '0'), type, date: dateToday(),
        status: 'Draft', projectId: '', sourceId: '', destinationId: '', vendorId: '', po: '',
        requestedBy: '', issuedTo: '', reason: '', lines: [makeLine()],
    };
}

export const makeLine = () => ({
    key: crypto.randomUUID(), materialId: '', ordered: '', received: '', accepted: '', rejected: '', cost: '', required: '', quantity: '',
});

const validNumber = (value, min = 0) => String(value ?? '').trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= min;
const present = (value) => Boolean(String(value ?? '').trim());

export function validateRecord(record, inventory, draft = false) {
    if (!record.date) return 'Enter a transaction date.';
    if (record.type === 'transfer' && record.sourceId && record.sourceId === record.destinationId) {
        return 'Choose a destination different from the source.';
    }
    const requirements = record.type === 'receipt'
        ? [record.po, record.vendorId, record.projectId, record.destinationId, record.requestedBy]
        : record.type === 'issue'
            ? [record.projectId, record.sourceId, record.requestedBy, record.issuedTo, record.reason]
            : [record.sourceId, record.destinationId, record.requestedBy, record.reason];
    if (!draft && requirements.some((value) => !present(value))) return 'Complete all required transaction fields.';
    for (const id of [record.sourceId, record.destinationId].filter(Boolean)) {
        if (!findById(inventory.locations, id)?.active) return 'Choose active storage locations.';
    }
    const stock = getStock(inventory);
    const totals = new Map();
    for (const [index, line] of record.lines.entries()) {
        const prefix = 'Line ' + (index + 1) + ': ';
        if (!line.materialId && draft) {
            const entered = [line.ordered, line.received, line.accepted, line.rejected, line.cost, line.required, line.quantity].some(present);
            if (!entered) continue;
        }
        if (!findById(inventory.materials, line.materialId)?.active) return prefix + 'select an active material.';
        if (record.type === 'receipt') {
            const amounts = [line.ordered, line.received, line.accepted, line.rejected, line.cost];
            if (draft && !amounts.every(present)) {
                if (amounts.filter(present).some((value) => !validNumber(value))) return prefix + 'enter non-negative quantities and unit cost.';
                continue;
            }
            if (!validNumber(line.ordered, 0.001) || !validNumber(line.received, 0.001) || amounts.slice(2).some((value) => !validNumber(value))) {
                return prefix + 'enter valid quantities and unit cost.';
            }
            if (round(Number(line.accepted) + Number(line.rejected)) !== round(Number(line.received))) {
                return prefix + 'accepted and rejected quantities must add up to the received quantity.';
            }
        } else {
            if (draft && !present(line.quantity)) continue;
            if (!validNumber(line.quantity, 0.001) || (record.type === 'issue' && (!validNumber(line.required, 0.001) || Number(line.quantity) > Number(line.required)))) {
                return prefix + 'enter a positive quantity no greater than the required quantity for an issue.';
            }
            const total = round((totals.get(line.materialId) ?? 0) + Number(line.quantity));
            if (record.sourceId && total > availableAt(stock, line.materialId, record.sourceId)) {
                return prefix + 'the combined quantity exceeds available stock.';
            }
            totals.set(line.materialId, total);
        }
    }
    return '';
}

export function saveRecord(inventory, record, status) {
    const existing = findById(inventory.records, record.id);
    if (existing && existing.status !== 'Draft') return { error: 'Only drafts can be edited or submitted.' };
    const error = validateRecord(record, inventory, status === 'Draft');
    if (error) return { error };
    const updated = { ...record, status, ...(status === 'Pending' ? { submittedDate: dateToday() } : {}) };
    const records = existing
        ? inventory.records.map((item) => item.id === updated.id ? updated : item)
        : [...inventory.records, updated];
    return { inventory: { ...inventory, records } };
}

export function decideRecord(inventory, id, decision, reason = '') {
    const record = findById(inventory.records, id);
    if (record?.status !== 'Pending') return { error: 'Only pending requests can be reviewed.' };
    if (decision === 'Rejected' && !reason.trim()) return { error: 'Enter a reason for rejection.' };
    const error = decision === 'Approved' ? validateRecord(record, inventory) : '';
    if (error) return { error };
    return {
        inventory: {
            ...inventory,
            records: inventory.records.map((item) => item.id !== id ? item : {
                ...item, status: decision, reviewer: 'Inventory Reviewer', decisionDate: dateToday(),
                postedAt: new Date().toISOString(), rejectionReason: reason.trim(),
            }),
        },
    };
}

export function saveMaster(inventory, kind, item) {
    const required = kind === 'materials'
        ? ['code', 'name', 'category', 'description', 'unit', 'minimum', 'reorder', 'cost']
        : ['code', 'name', 'type', 'address', 'contact', 'phone', 'capacity'];
    if (required.some((field) => !present(item[field]))) return { error: 'Complete all required fields.' };
    const code = item.code.trim().toUpperCase();
    if (inventory[kind].some((row) => row.id !== item.id && row.code.toUpperCase() === code)) {
        return { error: 'This code is already in use.' };
    }
    if (kind === 'materials' && (['minimum', 'reorder', 'cost'].some((key) => !validNumber(item[key])) || Number(item.reorder) < Number(item.minimum))) {
        return { error: 'Enter non-negative stock levels and cost. Reorder level must be at least the minimum.' };
    }
    const updated = { ...item, id: item.id || crypto.randomUUID(), code, name: item.name.trim() };
    if (kind === 'materials') {
        for (const key of ['minimum', 'reorder', 'cost']) updated[key] = Number(item[key]);
        const current = findById(inventory.materials, item.id);
        if (current && current.unit !== updated.unit && materialReferenced(inventory, item.id)) {
            return { error: 'The unit cannot be changed after stock or transactions reference this material.' };
        }
    }
    return { inventory: { ...inventory, [kind]: item.id
        ? inventory[kind].map((row) => row.id === item.id ? updated : row)
        : [...inventory[kind], updated],
    } };
}

function materialReferenced(inventory, id) {
    return opening.some(([materialId]) => materialId === id)
        || inventory.records.some((record) => record.lines.some((line) => line.materialId === id));
}

export function deleteMaterial(inventory, id) {
    if (materialReferenced(inventory, id)) return { error: 'This material has stock or transaction history. Deactivate it to retain its history.' };
    return { inventory: { ...inventory, materials: inventory.materials.filter((material) => material.id !== id) } };
}

export const field = (key, heading, options = {}) => ({ key, heading, value: (row) => row[key], ...options });
export const statusColumn = (heading = 'Status') => field('status', heading, { badge: true });
export const textMatches = (query, ...values) => values.some((value) => String(value ?? '').toLowerCase().includes((query ?? '').trim().toLowerCase()));
export const matches = (filter, value) => !filter || filter === value;
