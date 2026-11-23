import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

// Check if there are keys in vault or settings
try {
  const secrets = await client.query(`
    SELECT name, description, decrypted_secret 
    FROM vault.decrypted_secrets;
  `);
  console.log('Vault secrets:', secrets.rows.map(r => ({ name: r.name, desc: r.description })));
} catch (e) {
  console.log('Vault query error:', e.message);
}

// Check current_setting
try {
  const jwtSecret = await client.query(`SHOW "app.settings.jwt_secret";`);
  console.log('app.settings.jwt_secret:', jwtSecret.rows);
} catch (e) {
  console.log('JWT secret setting error:', e.message);
}

await client.end();
