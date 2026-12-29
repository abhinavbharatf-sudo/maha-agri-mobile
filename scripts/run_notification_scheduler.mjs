#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: RMS WhatsApp Notification Scheduler & Dispatcher Runner
 * Script: run_notification_scheduler.mjs
 * Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
 *
 * Description:
 *   Processes scheduled notifications from `rms_notification_queue`:
 *   - Booking confirmations
 *   - Automated reminders (24h, 3h, 10m before in IST)
 *   - Reschedule request decisions (Approval with slot swap, Rejection)
 *   - Provisional appointment letter notices (3-day signing deadline)
 *   - 7-day onboarding fee payment notices
 *   - Final appointment letters
 *
 * Idempotency & Safety:
 *   - Respects cancellations/reschedules (cancelled bookings are skipped)
 *   - Enforces unique idempotency_key
 *   - Logs delivery status into `rms_notification_delivery_log`
 *   - Supports live WhatsApp Business API or graceful simulation logging
 * ============================================================================
 */

import pg from 'pg';
import {
  loadDatabaseUrl,
  validateDatabaseUrl,
  maskConnectionString
} from './deploy_batch1.mjs';

const { Client } = pg;

function maskMobile(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `******${digits.slice(-4)}` : '[MASKED]';
}

async function processQueueViaEdgeFunction(batchSize = 20) {
  const supaUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaUrl || !serviceKey) return null;

  const endpoint = `${supaUrl.replace(/\/$/, '')}/functions/v1/whatsapp`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
    },
    body: JSON.stringify({
      action: 'processNotificationQueue',
      batchSize,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.error || `Edge Function processNotificationQueue failed (HTTP ${res.status})`);
  }
  return {
    claimed: Number(data?.claimed || 0),
    sent: Number(data?.dispatched || 0),
    failed: Number(data?.failed || 0),
  };
}

async function processQueueBatch(client, batchSize = 20) {
  // Claim items via the hardened atomic RPC
  const { rows: rpcRows } = await client.query(
    `SELECT public.rms_process_notification_batch($1) AS res;`,
    [batchSize]
  );

  const res = rpcRows[0]?.res;
  if (!res || !res.success) {
    throw new Error(res?.error || 'Failed to claim notification batch from queue');
  }

  const { claimed_count, skipped_count, items } = res;
  console.log(`[Queue Scanner] Claimed: ${claimed_count}, Automatically Skipped/Cancelled: ${skipped_count}`);

  if (!items || items.length === 0) {
    return { claimed: 0, sent: 0, failed: 0 };
  }

  let sentCount = 0;
  let failCount = 0;

  for (const item of items) {
    const queueId = item.queue_id;
    const recipient = item.recipient_mobile;
    const eventKey = item.event_key;
    const templateKey = item.template_key;
    const payload = item.payload || {};

    console.log(`\n▶ Processing Notification [Queue ID: ${queueId}]`);
    console.log(`   Event:     ${eventKey}`);
    console.log(`   Template:  ${templateKey}`);
    console.log(`   Recipient: ${maskMobile(recipient)}`);

    try {
      // Check for live WhatsApp credentials
      const apiToken = process.env.WHATSAPP_API_TOKEN || process.env.VITE_WHATSAPP_API_TOKEN;
      const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.VITE_WHATSAPP_PHONE_NUMBER_ID;

      let isDelivered = false;
      let deliveryDetails = '';

      if (apiToken && phoneId) {
        // Live WhatsApp Cloud API call
        console.log(`   [LIVE DISPATCH] Invoking WhatsApp Cloud API (Phone ID: ${phoneId})...`);
        const url = `https://graph.facebook.com/v19.0/${phoneId}/messages`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: recipient.replace(/\D/g, ''),
            type: 'template',
            template: {
              name: templateKey,
              language: { code: 'en' },
              components: [
                {
                  type: 'body',
                  parameters: Object.entries(payload).map(([_, val]) => ({
                    type: 'text',
                    text: String(val)
                  }))
                }
              ]
            }
          })
        });

        const respJson = await response.json();
        if (!response.ok) {
          throw new Error(`WhatsApp API responded ${response.status}: ${JSON.stringify(respJson)}`);
        }
        isDelivered = true;
        deliveryDetails = `WhatsApp Msg ID: ${respJson.messages?.[0]?.id || 'unknown'}`;
      } else {
        // Controlled Staging Simulation
        console.log(`   [SIMULATED DISPATCH] Live WhatsApp credentials not provided in staging.`);
        console.log(`   Message Payload Keys: ${Object.keys(payload).join(', ') || 'none'}`);
        isDelivered = true;
        deliveryDetails = `Simulated dispatch to ${maskMobile(recipient)} in Asia/Kolkata timezone`;
      }

      // Mark queue item as sent
      await client.query(`
        UPDATE public.rms_notification_queue
        SET status = 'sent',
            processed_at = now()
        WHERE id = $1;
      `, [queueId]);

      // Record delivery log
      await client.query(`
        INSERT INTO public.rms_notification_delivery_log (
          queue_id, channel, status, attempts, last_error, delivered_at
        ) VALUES (
          $1, 'whatsapp', 'sent', 1, $2, now()
        );
      `, [queueId, deliveryDetails]);

      console.log(`   ✅ Status: SENT (${deliveryDetails})`);
      sentCount++;
    } catch (dispatchErr) {
      console.error(`   ❌ Dispatch Failed: ${dispatchErr.message}`);

      // Mark queue item as failed
      await client.query(`
        UPDATE public.rms_notification_queue
        SET status = 'failed',
            last_error = $2,
            processed_at = now()
        WHERE id = $1;
      `, [queueId, dispatchErr.message]);

      // Record failed delivery log
      await client.query(`
        INSERT INTO public.rms_notification_delivery_log (
          queue_id, channel, status, attempts, last_error
        ) VALUES (
          $1, 'whatsapp', 'failed', 1, $2
        );
      `, [queueId, dispatchErr.message]);

      failCount++;
    }
  }

  return { claimed: claimed_count, sent: sentCount, failed: failCount };
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const isLoop = process.argv.includes('--loop');
  const batchSizeArg = process.argv.find(a => a.startsWith('--batch='));
  const batchSize = batchSizeArg ? parseInt(batchSizeArg.split('=')[1], 10) : 20;

  const dbUrl = loadDatabaseUrl();
  const validation = validateDatabaseUrl(dbUrl);
  if (!validation.valid) {
    console.error(`🚨 [SCHEDULER BLOCKED]: ${validation.error}`);
    process.exit(1);
  }

  console.log('====================================================================');
  console.log('MAHA-AGRI: RMS WhatsApp Notification Scheduler & Dispatcher');
  console.log(`Target:      ${maskConnectionString(dbUrl)}`);
  console.log(`Batch Size:  ${batchSize}`);
  console.log(`Mode:        ${isDryRun ? 'DRY-RUN' : isLoop ? 'CONTINUOUS POLLING' : 'SINGLE BATCH'}`);

  const apiToken = process.env.WHATSAPP_API_TOKEN || process.env.VITE_WHATSAPP_API_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.VITE_WHATSAPP_PHONE_NUMBER_ID;
  if (!apiToken || !phoneId) {
    console.log('Provider:    SIMULATED STAGING (WHATSAPP_API_TOKEN / PHONE_NUMBER_ID not configured)');
  } else {
    console.log(`Provider:    LIVE CLOUD API (Phone ID: ${phoneId})`);
  }
  console.log('====================================================================\n');

  const supaUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const useEdgeDispatcher = Boolean(supaUrl && serviceKey);

  if (isDryRun) {
    console.log('🛡️ DRY-RUN: Connection string verified. Exiting without modifying database.');
    process.exit(0);
  }

  if (useEdgeDispatcher) {
    console.log('Provider:    WHATAPI VIA SUPABASE EDGE FUNCTION (processNotificationQueue)');
    if (isLoop) {
      console.log('Starting Edge Function polling loop (every 60 seconds)... Press Ctrl+C to stop.');
      while (true) {
        await processQueueViaEdgeFunction(batchSize);
        await new Promise(r => setTimeout(r, 60000));
      }
    } else {
      const summary = await processQueueViaEdgeFunction(batchSize);
      console.log('\n====================================================================');
      console.log(`BATCH SUMMARY: Claimed: ${summary.claimed}, Sent: ${summary.sent}, Failed: ${summary.failed}`);
      console.log('====================================================================\n');
    }
    return;
  }

  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    const { rows: dbInfo } = await client.query('SELECT current_database() AS db_name, current_user AS user_name;');
    console.log(`✅ Connected to DB: ${dbInfo[0].db_name} as ${dbInfo[0].user_name}\n`);

    if (isLoop) {
      console.log('Starting polling loop (every 10 seconds)... Press Ctrl+C to stop.');
      while (true) {
        await processQueueBatch(client, batchSize);
        await new Promise(r => setTimeout(r, 10000));
      }
    } else {
      const summary = await processQueueBatch(client, batchSize);
      console.log('\n====================================================================');
      console.log(`BATCH SUMMARY: Claimed: ${summary.claimed}, Sent: ${summary.sent}, Failed: ${summary.failed}`);
      console.log('====================================================================\n');
    }
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Scheduler fatal error:', err);
  process.exit(1);
});
