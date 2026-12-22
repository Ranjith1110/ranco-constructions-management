// Usage: node scripts/reconcileProjectStatus.js          (dry run: lists projects that would change)
//        node scripts/reconcileProjectStatus.js --apply  (applies; safe to repeat)
import 'dotenv/config';
import pool from '../config/db.js';
import { reconcileAll } from '../services/projectStatusReconcile.js';

const apply = process.argv.includes('--apply');
const rows = await reconcileAll(pool, { apply });
console.log(`${apply ? 'Corrected' : 'Would correct'} ${rows.length} project(s)`);
for (const r of rows) console.log(`  #${r.id} ${r.name} (was ${r.from})`);
await pool.end();
