/** .env'deki veritabanı yoksa oluşturur (npm run db:create). */
import { Client } from 'pg';
import { ENV } from '../src/config/env';

async function main() {
  const { HOST, PORT, USER, PASSWORD, NAME } = ENV.DB;
  const client = new Client({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: 'postgres' });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [NAME]);
    if (found.rowCount) {
      console.log(`[db:create] '${NAME}' zaten var.`);
    } else {
      await client.query(`CREATE DATABASE "${NAME.replace(/"/g, '""')}"`);
      console.log(`[db:create] '${NAME}' oluşturuldu.`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[db:create] Hata:', err.message);
  process.exitCode = 1;
});
