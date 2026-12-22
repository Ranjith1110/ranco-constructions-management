// Built-in Setup Library template: ONE original, generic starting structure for building construction estimates.
// It is reusable master data, not demonstration data: it holds NO quantities, NO rates and NO prices (every item needs pricing),
// and it does not replace project-specific engineering requirements. Item descriptions are deliberately generic.
// Item codes are stable (<GROUP>-<AREA>-<NNN>) and unique within the template. work_type separates material supply from installation:
//   supply = material only, install = labour/installation only, supply_install = one all-inclusive rate that lists the supply codes it covers.

export const BUILTIN_KEY = 'complete-building-construction-standard';
export const BUILTIN_VERSION = 1;
export const BUILTIN_NAME = 'Complete Building Construction — Standard Setup';
export const BUILTIN_CATEGORY = 'Building Construction';
export const BUILTIN_DESCRIPTION = 'A configurable starting template for residential and commercial building estimates, covering engineering, procurement, construction, building services and project handover.';

const NOTE_SPEC = 'Generic placeholder: confirm the specification against the approved project drawings and applicable standards.';
const SUPPLY = 'Supply of material only. Installation is priced in the construction group.';

// [description, unit, specification?]
const scope = (code, title, description, items, workType) => ({
    title, description,
    items: items.map(([d, unit, spec], i) => ({ item_code: `${code}-${String(i + 1).padStart(3, '0')}`, description: d, unit, specification: spec, ...(workType ? { work_type: workType } : {}) })),
});

const ENGINEERING = [
    scope('ENG-SUR', 'E1 — Site Investigation and Planning', 'Surveys and investigation needed before design and planning.', [
        ['Initial site inspection', 'Visit'], ['Land and boundary survey', 'Lot'], ['Topographical survey', 'Lot'],
        ['Soil investigation', 'Lot', 'Number and depth of boreholes to be fixed by the geotechnical consultant.'], ['Geotechnical report', 'Lot'], ['Preliminary project planning', 'Lot'],
    ], 'service'),
    scope('ENG-DES', 'E2 — Architectural, Structural and Services Design', 'Design deliverables from concept to coordinated technical documentation.', [
        ['Concept development', 'Lot'], ['Architectural drawings', 'Drawing'], ['Detailed working drawings', 'Drawing'], ['Structural analysis and design', 'Lot'],
        ['Foundation design', 'Lot'], ['Reinforcement detailing', 'Drawing'], ['Electrical layout design', 'Drawing'], ['Plumbing and drainage design', 'Drawing'],
        ['Coordination of services', 'Lot'], ['Technical documentation', 'Lot'],
    ], 'service'),
    scope('ENG-APP', 'E3 — Approvals and Pre-Construction Preparation', 'Documentation, approvals and planning completed before site work starts.', [
        ['Planning documentation', 'Lot'], ['Statutory approval coordination', 'Service', 'Government fees are normally paid by the client and are not included here unless stated.'],
        ['Construction method planning', 'Lot'], ['Preliminary quantity takeoff', 'Lot'], ['Project execution schedule', 'Lot'], ['Contract and specification preparation', 'Lot'],
    ], 'service'),
];

const PROCUREMENT = [
    scope('PRC-CIV', 'P1 — Structural and Civil Materials', 'Material supply for structure and civil works. Installation is priced under Construction.', [
        ['Cement', 'Bag', SUPPLY], ['Reinforcement steel', 'Ton', SUPPLY], ['M-sand', 'Cum', SUPPLY], ['Coarse aggregate', 'Cum', SUPPLY], ['Filling material', 'Cum', SUPPLY],
        ['Bricks or concrete blocks', 'Nos', SUPPLY], ['Ready-mix concrete', 'Cum', 'Supply to site. Placing and finishing are priced in the construction group.'], ['Formwork materials', 'Sqm', SUPPLY],
    ], 'supply'),
    scope('PRC-MEP', 'P2 — Electrical, Plumbing and Building Services', 'Material supply for electrical, plumbing and drainage services.', [
        ['Electrical conduits', 'Rmt', SUPPLY], ['Electrical cables', 'Rmt', SUPPLY], ['Distribution board', 'Nos', SUPPLY], ['Switches and sockets', 'Nos', SUPPLY],
        ['Water supply pipes', 'Rmt', SUPPLY], ['Drainage pipes', 'Rmt', SUPPLY], ['Plumbing fittings', 'Lot', SUPPLY], ['Sanitary fixtures', 'Nos', SUPPLY],
    ], 'supply'),
    scope('PRC-FIN', 'P3 — Finishing Materials and Equipment', 'Finishing material supply, plus equipment rental and scaffolding hire.', [
        ['Flooring materials', 'Sqft', SUPPLY], ['Wall tiles', 'Sqft', SUPPLY], ['Waterproofing materials', 'Ltr', SUPPLY], ['Paint and primer', 'Ltr', SUPPLY],
        ['Doors and windows', 'Nos', SUPPLY], ['Hardware and accessories', 'Lot', SUPPLY], ['Equipment rental', 'Day', 'Hire of equipment for the period needed; operator and fuel terms to be stated.'],
        ['Scaffolding hire', 'Month', 'Hire for the period needed; erection and dismantling terms to be stated.'],
    ]),
];
// equipment and scaffolding are hire services, not material supply
PROCUREMENT[2].items[6].work_type = 'service';
PROCUREMENT[2].items[7].work_type = 'service';
PROCUREMENT[2].items.forEach((i) => { if (!i.work_type) i.work_type = 'supply'; });

const INSTALL = 'Installation / labour only. If your contractor quotes one all-inclusive supply-and-install rate, set the work type to "Supply & install" and list the material codes it covers.';
const CONSTRUCTION = [
    scope('CON-SIT', 'C1 — Site Preparation and Mobilization', 'Work needed to open and secure the site.', [
        ['Site clearing', 'Sqm'], ['Temporary site establishment', 'Lot'], ['Construction setting out', 'Lot'], ['Temporary utilities', 'Month'], ['Safety arrangements', 'Lot'],
    ], 'install'),
    scope('CON-FDN', 'C2 — Excavation and Foundation', 'Earthwork and foundation construction.', [
        ['Earthwork excavation', 'Cum'], ['Backfilling', 'Cum'], ['Compaction', 'Cum'], ['Foundation concrete placing and finishing', 'Cum', INSTALL],
        ['Foundation formwork fixing', 'Sqm', INSTALL], ['Reinforcement installation in foundations', 'Ton', INSTALL], ['Plinth work', 'Sqm'],
    ], 'install'),
    scope('CON-STR', 'C3 — Structural Works', 'Superstructure columns, beams, slabs and stairs.', [
        ['Column construction', 'Cum', INSTALL], ['Beam construction', 'Cum', INSTALL], ['Slab construction', 'Cum', INSTALL], ['Staircase works', 'Nos'],
        ['Structural formwork fixing', 'Sqm', INSTALL], ['Reinforcement fixing', 'Ton', INSTALL], ['Concrete placement', 'Cum', INSTALL],
    ], 'install'),
    scope('CON-MAS', 'C4 — Masonry and Surface Preparation', 'Walls, partitions and plaster.', [
        ['Internal wall masonry', 'Sqm', INSTALL], ['External wall masonry', 'Sqm', INSTALL], ['Partition works', 'Sqm'], ['Internal plastering', 'Sqm', INSTALL],
        ['External plastering', 'Sqm', INSTALL], ['Surface preparation', 'Sqm'],
    ], 'install'),
    scope('CON-SRV', 'C5 — Building Services and Finishing', 'Installation of services and finishes.', [
        ['Electrical installation', 'Lot', INSTALL], ['Plumbing installation', 'Lot', INSTALL], ['Drainage installation', 'Lot', INSTALL], ['Waterproofing installation', 'Sqm', INSTALL],
        ['Floor and wall tile installation', 'Sqft', INSTALL], ['Door and window installation', 'Nos', INSTALL], ['Painting', 'Sqft', INSTALL], ['Fixture installation', 'Nos', INSTALL],
        ['External finishing works', 'Sqm'],
    ], 'install'),
    scope('CON-HND', 'C6 — Testing and Project Handover', 'Testing, rectification and handover.', [
        ['Electrical testing', 'Lot'], ['Plumbing pressure testing', 'Lot'], ['Waterproofing inspection', 'Lot'], ['Final quality inspection', 'Visit'],
        ['Defect rectification', 'Lot'], ['Final cleaning', 'Lot'], ['As-built documentation', 'Lot'], ['Client handover', 'Lot'],
    ], 'service'),
];

export const BUILTIN_TREE = {
    groups: [
        { name: 'Engineering', scopes: ENGINEERING },
        { name: 'Procurement', scopes: PROCUREMENT },
        { name: 'Construction', scopes: CONSTRUCTION },
    ].map((g) => ({ ...g, scopes: g.scopes.map((s) => ({ ...s, assumptions: NOTE_SPEC, items: s.items.map((i) => ({ ...i, quantity: 0, selling_rate: 0, cost_rate: 0, tax_rate: 0 })) })) })),
};
// supply-only wording applies to Procurement; strip the generic spec note from the scope text of non-technical service scopes is unnecessary.

/** Inserts or refreshes the built-in template. Idempotent: no change on repeated runs, user templates are never touched, no audit event. */
export async function seedBuiltinTemplates(db) {
    const existing = (await db.query('SELECT id, version, is_builtin FROM boq_templates WHERE template_key = $1', [BUILTIN_KEY])).rows[0];
    if (existing) {
        if (existing.version < BUILTIN_VERSION) {
            await db.query(`UPDATE boq_templates SET data = $2::jsonb, description = $3, category = $4, version = $5, updated_at = clock_timestamp() WHERE id = $1 AND is_builtin`,
                [existing.id, JSON.stringify(BUILTIN_TREE), BUILTIN_DESCRIPTION, BUILTIN_CATEGORY, BUILTIN_VERSION]);
        }
        return { created: false };
    }
    const key = (n) => n.toLowerCase().replace(/\s+/g, ' ');
    let name = BUILTIN_NAME;
    // A user template that already uses this name keeps it; the built-in then takes a distinguishing suffix.
    if ((await db.query('SELECT 1 FROM boq_templates WHERE name_key = $1', [key(name)])).rows[0]) name = `${BUILTIN_NAME} (Built-in)`;
    await db.query(`INSERT INTO boq_templates (name, name_key, description, data, version, template_key, is_builtin, category)
                    VALUES ($1,$2,$3,$4::jsonb,$5,$6,true,$7) ON CONFLICT DO NOTHING`, [name, key(name), BUILTIN_DESCRIPTION, JSON.stringify(BUILTIN_TREE), BUILTIN_VERSION, BUILTIN_KEY, BUILTIN_CATEGORY]);
    return { created: true };
}
