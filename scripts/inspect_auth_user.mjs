import pg from "pg";
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from "./deploy_batch1.mjs";

const dbUrl = loadDatabaseUrl();
const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

const { rows } = await pool.query(`
  SELECT id, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, confirmed_at, email_confirmed_at, banned_until, deleted_at, last_sign_in_at
  FROM auth.users
  WHERE email = 'super_admin@abhinavbharat.org'
`);

console.log("User in auth.users:", rows[0]);
await pool.end();
