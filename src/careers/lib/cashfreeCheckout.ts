// ============================================================================
// MAHA-AGRI RMS Careers — Shared Cashfree PG v3 Checkout & Verification Helper
// Supports Cashfree _modal checkout, hosted checkout fallback, and return_url
// query verification while keeping Razorpay legacy compatibility if enabled.
// ============================================================================

import { getCandidatePaymentAuthHeaders } from './api';
import { safeExternalHttpUrl } from '../../lib/utils/security';

export type RmsFeeType = 'application_fee' | 'onboarding_fee';

export interface CashfreeOrderPayload {
  success?: boolean;
  provider?: string;
  orderId?: string;
  amount?: number;
  currency?: string;
  paymentSessionId?: string;
  paymentLink?: string;
  environment?: 'SANDBOX' | 'PRODUCTION' | string;
  keyId?: string;
  message?: string;
}

export interface RmsCheckoutOutcome {
  status: 'verified' | 'dismissed' | 'redirecting';
  orderId: string;
  paymentId?: string;
  message?: string;
}

const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const RAZORPAY_SDK_URL = 'https://checkout.razorpay.com/v1/checkout.js';

function loadExternalScript(src: string, isLoaded: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && isLoaded()) {
      resolve(true);
      return;
    }
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function buildCashfreeReturnUrl(
  pathname: string,
  applicationId: string,
  paymentType: RmsFeeType,
): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const origin = window.location.origin;
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${origin}${cleanPath}?cf_order_id={order_id}&app_id=${encodeURIComponent(applicationId)}&payment_type=${encodeURIComponent(paymentType)}`;
}

export function extractCashfreeReturnParams(): {
  orderId: string;
  applicationId: string;
  paymentType: RmsFeeType;
} | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get('cf_order_id')?.trim();
  const applicationId = params.get('app_id')?.trim();
  if (!orderId || !applicationId) return null;
  const paymentType: RmsFeeType =
    params.get('payment_type') === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
  return { orderId, applicationId, paymentType };
}

export function clearCashfreeReturnQueryParams(): void {
  if (typeof window !== 'undefined') {
    window.history.replaceState({}, '', window.location.pathname);
  }
}

export async function verifyRmsPaymentOrder(
  apiBaseUrl: string,
  params: {
    applicationId: string;
    candidateId?: string;
    orderId: string;
    paymentType: RmsFeeType;
    paymentId?: string;
    signature?: string;
  },
): Promise<{ ok: boolean; success: boolean; paymentId?: string; message?: string }> {
  const authHeaders = await getCandidatePaymentAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error('Authentication session expired. Please sign in again before verifying payment.');
  }

  const verifyRes = await fetch(`${apiBaseUrl}/api/v1/integration/rms/payment/verify`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      applicationId: params.applicationId,
      candidateId: params.candidateId,
      orderId: params.orderId,
      ...(params.paymentId ? { paymentId: params.paymentId } : {}),
      ...(params.signature ? { signature: params.signature } : {}),
      paymentType: params.paymentType,
    }),
  });

  const verifyData = await verifyRes.json().catch(() => ({}));
  return {
    ok: verifyRes.ok,
    success: Boolean(verifyRes.ok && verifyData.success),
    paymentId: verifyData.paymentId,
    message: verifyData.message || verifyData.error,
  };
}

export async function executeRmsOrderCheckout(params: {
  apiBaseUrl: string;
  orderData: CashfreeOrderPayload;
  applicationId: string;
  candidateId?: string;
  paymentType: RmsFeeType;
  description: string;
  prefill?: { name?: string; contact?: string; email?: string };
  themeColor?: string;
}): Promise<RmsCheckoutOutcome> {
  const { apiBaseUrl, orderData, applicationId, candidateId, paymentType } = params;
  const orderId = orderData.orderId || '';
  if (!orderId) {
    throw new Error(orderData.message || 'Invalid payment order response from server.');
  }

  // Legacy Razorpay branch if server explicitly responds with provider=RAZORPAY & keyId
  if (orderData.provider === 'RAZORPAY' && orderData.keyId && !orderData.paymentSessionId) {
    const rzpReady = await loadExternalScript(
      RAZORPAY_SDK_URL,
      () => Boolean((window as any).Razorpay),
    );
    if (!rzpReady) {
      throw new Error('Could not load payment gateway checkout script.');
    }

    return new Promise<RmsCheckoutOutcome>((resolve, reject) => {
      const rzp = new (window as any).Razorpay({
        key: orderData.keyId,
        amount: Math.round(Number(orderData.amount || 0) * 100),
        currency: orderData.currency || 'INR',
        name: 'MAHA-AGRI Recruitment Platform',
        description: params.description,
        order_id: orderId,
        prefill: params.prefill,
        theme: { color: params.themeColor || '#047857' },
        handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          try {
            const verified = await verifyRmsPaymentOrder(apiBaseUrl, {
              applicationId,
              candidateId,
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              paymentType,
            });
            if (verified.success) {
              resolve({ status: 'verified', orderId, paymentId: response.razorpay_payment_id });
            } else {
              reject(new Error(verified.message || 'Payment verification failed.'));
            }
          } catch (err) {
            reject(err);
          }
        },
        modal: {
          ondismiss: () => resolve({ status: 'dismissed', orderId }),
        },
      });
      rzp.on('payment.failed', (failResp: any) => {
        reject(new Error(failResp?.error?.description || 'Transaction declined by bank.'));
      });
      rzp.open();
    });
  }

  // Primary Cashfree PG v3 Checkout
  const safePaymentLink = safeExternalHttpUrl(orderData.paymentLink);
  if (!orderData.paymentSessionId) {
    if (safePaymentLink && typeof window !== 'undefined') {
      window.location.href = safePaymentLink;
      return { status: 'redirecting', orderId };
    }
    throw new Error('Cashfree payment session could not be initialized.');
  }

  const cfReady = await loadExternalScript(
    CASHFREE_SDK_URL,
    () => typeof (window as any).Cashfree === 'function',
  );

  if (!cfReady) {
    if (safePaymentLink && typeof window !== 'undefined') {
      window.location.href = safePaymentLink;
      return { status: 'redirecting', orderId };
    }
    throw new Error('Could not load Cashfree payment gateway script. Please check your internet connection or ad-blocker.');
  }

  const cfMode = String(orderData.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'production' : 'sandbox';
  const cashfree = (window as any).Cashfree({ mode: cfMode });
  const checkoutRes = await cashfree.checkout({
    paymentSessionId: orderData.paymentSessionId,
    redirectTarget: '_modal',
  });

  if (checkoutRes?.redirect) {
    return { status: 'redirecting', orderId };
  }

  // Authoritatively verify against backend Cashfree PG order lookup
  const verifyResult = await verifyRmsPaymentOrder(apiBaseUrl, {
    applicationId,
    candidateId,
    orderId,
    paymentType,
  });

  if (verifyResult.success) {
    return {
      status: 'verified',
      orderId,
      paymentId: verifyResult.paymentId || `CFPAY_${orderId}`,
      message: verifyResult.message,
    };
  }

  const errMsg = String(checkoutRes?.error?.message || verifyResult.message || '');
  const isPendingOrClosed =
    /still pending confirmation/i.test(errMsg) ||
    /aborted|closed|cancelled by user|user closed/i.test(String(checkoutRes?.error?.message || ''));
  if (isPendingOrClosed && !/could not be completed \(FAILED/i.test(errMsg)) {
    return {
      status: 'dismissed',
      orderId,
      message: 'Payment checkout closed. Your pending fee obligation remains active.',
    };
  }

  throw new Error(errMsg || 'Payment verification failed. Please retry or contact HR support.');
}
