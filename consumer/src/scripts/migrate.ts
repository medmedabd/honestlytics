import 'dotenv/config';
import { migrate } from '../migrate';

const url = process.env.POSTGRES_URL;
if (!url) throw new Error('POSTGRES_URL is required');

migrate(url, { seed: process.env.SEED_DEMO === 'true' })
  .then((applied) => console.log(`[migrate] applied: ${applied.join(', ') || 'nothing, up to date'}`))
  .catch((err) => {
    console.error('[migrate] failed:', err);
    process.exit(1);
  });
