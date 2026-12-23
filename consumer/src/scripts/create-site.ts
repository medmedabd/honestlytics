// Registers a site and prints its keys. The read key is shown only once.
//   npm run create-site -- --domain=example.com --name="Example"
import 'dotenv/config';
import { createHash, randomBytes } from 'crypto';
import { parseArgs } from 'util';
import pool from '../config/postgres';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { domain: { type: 'string' }, name: { type: 'string' } } });
  if (!values.domain) throw new Error('--domain is required');

  const readKey = `rk_${randomBytes(24).toString('hex')}`;
  const { rows } = await pool.query<{ id: string; write_key: string }>(
    'INSERT INTO sites (domain, name, read_key_hash) VALUES ($1, $2, $3) RETURNING id, write_key',
    [values.domain, values.name ?? values.domain, createHash('sha256').update(readKey).digest('hex')],
  );
  console.log(`site_id:   ${rows[0]!.id}\nwrite_key: ${rows[0]!.write_key}\nread_key:  ${readKey}`);
}

main()
  .catch((err: Error) => {
    console.error(`[create-site] failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
