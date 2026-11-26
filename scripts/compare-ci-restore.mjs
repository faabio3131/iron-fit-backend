// Read-only comparison of the disposable source and restored databases in CI.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const base = new URL(process.env.DATABASE_URL);
assert.ok(['localhost','127.0.0.1'].includes(base.hostname) && base.pathname === '/iron_ci');
async function inventory(database) {
  const url = new URL(base);
  url.pathname = '/' + database;
  const db = new PrismaClient({datasources:{db:{url:String(url)}}});
  try {
    const tables = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`;
    const rows = {};
    for (const {tablename} of tables) {
      const name = '"' + tablename.replaceAll('"','""') + '"';
      // Compare duplicates and NULLs as well as primary keys. Only aggregate totals go to logs.
      const [row] = await db.$queryRawUnsafe('SELECT count(*)::int AS count, md5(string_agg(h,\'\' ORDER BY h)) AS digest FROM (SELECT md5(to_jsonb(t)::text) AS h FROM public.' + name + ' t) s');
      rows[tablename] = row;
    }
    return rows;
  } finally { await db.$disconnect(); }
}
const [original,restored] = await Promise.all([inventory('iron_ci'), inventory('iron_c11_restore')]);
assert.deepEqual(Object.keys(restored),Object.keys(original));
for (const name of Object.keys(original)) assert.ok(original[name].count===restored[name].count &&
  original[name].digest===restored[name].digest, 'restore differs in '+name);
const rows=Object.values(original).reduce((sum,row)=>sum+row.count,0);
assert.ok(rows>0);
console.log(JSON.stringify({tables:Object.keys(original).length,rows,divergentTables:0}));
