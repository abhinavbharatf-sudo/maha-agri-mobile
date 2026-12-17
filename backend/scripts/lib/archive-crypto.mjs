#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 32;
const IV_BYTES = 16;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function getPassphrase() {
  const pass = process.env.MAHA_BACKUP_PASSPHRASE;
  if (!pass || pass.length < 12) {
    throw new Error('MAHA_BACKUP_PASSPHRASE must be provided via environment variable (minimum 12 characters).');
  }
  return pass;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function encryptFile(inputPath, outputPath) {
  const passphrase = getPassphrase();
  const plaintext = await fs.readFile(inputPath);
  const rawHash = sha256(plaintext);

  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, KEY_BYTES, 'sha256');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = Buffer.concat([salt, iv, authTag, ciphertext]);

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, payload);

  return {
    rawSizeBytes: plaintext.length,
    rawSha256: rawHash,
    encryptedSizeBytes: payload.length,
    encryptedSha256: sha256(payload),
  };
}

function decryptBuffer(payload, passphrase) {
  if (payload.length < SALT_BYTES + IV_BYTES + TAG_BYTES) {
    throw new Error('Encrypted payload too short or corrupted.');
  }
  const salt = payload.subarray(0, SALT_BYTES);
  const iv = payload.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const authTag = payload.subarray(SALT_BYTES + IV_BYTES, SALT_BYTES + IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(SALT_BYTES + IV_BYTES + TAG_BYTES);

  const key = crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, KEY_BYTES, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function verifyFile(encPath, expectedRawSha256) {
  const passphrase = getPassphrase();
  const payload = await fs.readFile(encPath);
  const plaintext = decryptBuffer(payload, passphrase);
  const actualRawSha256 = sha256(plaintext);
  if (expectedRawSha256 && actualRawSha256 !== expectedRawSha256) {
    throw new Error(`Decrypted SHA-256 mismatch for ${encPath}: expected ${expectedRawSha256}, got ${actualRawSha256}`);
  }
  return {
    verified: true,
    rawSizeBytes: plaintext.length,
    rawSha256: actualRawSha256,
    encryptedSha256: sha256(payload),
  };
}

async function decryptToFile(encPath, outputPath) {
  const passphrase = getPassphrase();
  const payload = await fs.readFile(encPath);
  const plaintext = decryptBuffer(payload, passphrase);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, plaintext);
  return {
    rawSizeBytes: plaintext.length,
    rawSha256: sha256(plaintext),
  };
}

async function main() {
  const [cmd, arg1, arg2] = process.argv.slice(2);
  if (cmd === 'encrypt' && arg1 && arg2) {
    const res = await encryptFile(arg1, arg2);
    console.log(JSON.stringify(res));
  } else if (cmd === 'verify' && arg1) {
    const res = await verifyFile(arg1, arg2);
    console.log(JSON.stringify(res));
  } else if (cmd === 'decrypt' && arg1 && arg2) {
    const res = await decryptToFile(arg1, arg2);
    console.log(JSON.stringify(res));
  } else {
    console.error('Usage: archive-crypto.mjs <encrypt|verify|decrypt> <input> [output|expectedRawSha256]');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
