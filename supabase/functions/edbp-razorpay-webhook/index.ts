/**
 * Supabase Edge Function: edbp-razorpay-webhook
 * Description: Cryptographically verifies Razorpay webhook signatures using HMAC SHA-256
 *              before calling edbp_verify_payment_webhook RPC.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { hmac } from 'https://deno.land/x/hmac@v2.0.1/mod.ts';

const RAZORPAY_WEBHOOK_SECRET = Deno.env.get('RAZORPAY_WEBHOOK_SECRET') || 'maha_agri_edbp_webhook_secret_2026';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  try {
    const signature = req.headers.get('x-razorpay-signature');
    if (!signature) {
      return new Response(JSON.stringify({ error: 'Missing Razorpay signature' }), { status: 400 });
    }

    const rawBody = await req.text();
    const expectedSignature = hmac('sha256', RAZORPAY_WEBHOOK_SECRET, rawBody, 'utf8', 'hex');

    if (signature !== expectedSignature) {
      return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), { status: 401 });
    }

    const event = JSON.parse(rawBody);
    if (event.event !== 'payment.captured') {
      return new Response(JSON.stringify({ message: 'Ignored non-capture event' }), { status: 200 });
    }

    const paymentEntity = event.payload?.payment?.entity;
    const paymentReference = paymentEntity?.notes?.payment_reference || paymentEntity?.description;
    const razorpayPaymentId = paymentEntity?.id;
    const razorpayOrderId = paymentEntity?.order_id;

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data, error } = await supabase.rpc('edbp_verify_payment_webhook', {
      p_event_id: event.id || `evt_${Date.now()}`,
      p_payment_reference: paymentReference,
      p_razorpay_payment_id: razorpayPaymentId,
      p_razorpay_order_id: razorpayOrderId,
      p_payload: event,
    });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
});
