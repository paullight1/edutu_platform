// Seed the local tracker with public opportunity IDs so its foreign keys match
// the opportunities a learner can open. Never read credentials or a remote DSN.
import pg from 'pg';

const pageSize = 60;
const lastPublicOffset = 2040;
const columns = [
  'id', 'title', 'summary', 'description', 'category', 'canonical_category',
  'type', 'organization', 'location', 'eligibility', 'eligibility_criteria',
  'funding_type', 'target_region', 'open_date', 'close_date', 'deadline',
  'source_url', 'canonical_url', 'verified_provider_url', 'apply_url',
  'application_url', 'image_url', 'tags', 'skills', 'is_remote', 'is_featured',
  'status', 'verification_status', 'last_verified_at', 'created_at',
];

const fields = columns.join(', ');
const db = new pg.Client({
  host: '/tmp', port: 5432, database: 'edutu_web_dev',
  connectionTimeoutMillis: 5000,
});
await db.connect();
try {
  let inserted = 0;
  for (let offset = 0; offset <= lastPublicOffset; offset += pageSize) {
    const url = new URL('https://backend.edutu.org/opportunities');
    url.search = new URLSearchParams({ status: 'active', limit: String(pageSize), offset: String(offset) });
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Public opportunity feed returned ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Expected a page of public opportunities');
    const verified = rows
      .filter(row => row.status === 'active' && row.trust?.verificationStatus === 'verified')
      .map(row => {
        const record = Object.fromEntries(columns.map(column => [column, row[column]]));
        record.verification_status = row.trust.verificationStatus;
        record.last_verified_at = row.trust.lastVerifiedAt;
        return record;
      });
    const result = await db.query(
      `insert into public.opportunities (${fields})
       select ${fields} from jsonb_populate_recordset(null::public.opportunities, $1::jsonb)
       on conflict do nothing`,
      [JSON.stringify(verified)],
    );
    inserted += result.rowCount;
    if (rows.length < pageSize) break;
  }
  console.log(`Added ${inserted} public opportunities to edutu_web_dev.`);
} finally {
  await db.end();
}
