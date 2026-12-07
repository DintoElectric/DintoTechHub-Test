import { getDatabase } from '@netlify/database';

let client;
const database = () => (client ||= getDatabase());

// Run one query, return the rows.
export async function q(text, params = []) {
  const res = await database().pool.query(text, params);
  return res.rows;
}

// Run several queries in one transaction. `fn` receives a query function.
export async function tx(fn) {
  const conn = await database().pool.connect();
  try {
    await conn.query('BEGIN');
    const run = async (text, params = []) => (await conn.query(text, params)).rows;
    const result = await fn(run);
    await conn.query('COMMIT');
    return result;
  } catch (err) {
    try { await conn.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }
}

export async function audit(user, action, entity, entityId, summary = '', run = q) {
  await run(
    'INSERT INTO safety_audit_log (username, action, entity, entity_id, summary) VALUES ($1,$2,$3,$4,$5)',
    [user.username, action, entity, String(entityId ?? ''), String(summary).slice(0, 500)],
  );
}
