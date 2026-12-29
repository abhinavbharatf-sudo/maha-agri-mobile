// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Standalone Backup Runner (Outside Main NestJS Web Process)
// Usage: npx ts-node scripts/run-supabase-backup.ts [--output-dir <path>]
// ============================================================================

import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as path from 'path';
import * as os from 'os';
import { SupabaseBackupService } from '../src/modules/backup/supabase-backup.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.development', '.env', '../.env'],
    }),
  ],
  providers: [SupabaseBackupService],
})
class StandaloneBackupCliModule {}

async function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--output-dir');
  const outputDir =
    outIdx >= 0 && args[outIdx + 1]
      ? path.resolve(args[outIdx + 1])
      : path.join(os.tmpdir(), 'maha-agri-backups', `cli-backup-${Date.now()}`);

  const app = await NestFactory.createApplicationContext(StandaloneBackupCliModule, {
    logger: ['log', 'warn', 'error'],
  });

  try {
    const backupService = app.get(SupabaseBackupService);
    const result = await backupService.runBackup({ outputDir, encrypt: true });
    console.log(
      JSON.stringify(
        {
          success: result.success,
          outputPath: result.outputPath,
          durationMs: result.durationMs,
          layerCount: result.manifest?.layers.length ?? 0,
          errors: result.errors,
        },
        null,
        2,
      ),
    );
    if (!result.success) {
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Standalone backup runner failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
