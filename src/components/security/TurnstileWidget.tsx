import { useEffect, useRef } from 'react';
import { resolveRuntimeSitekey } from '../../lib/security/turnstileConfig';

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export function getTurnstileSiteKey(): string {
  const envObj = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : ({} as Record<string, any>);
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  return resolveRuntimeSitekey({
    rawSitekey: envObj.VITE_TURNSTILE_SITE_KEY || '',
    mode: envObj.MODE,
    appEnv: envObj.VITE_APP_ENV,
    viteDev: envObj.DEV === true,
    viteProd: envObj.PROD === true,
    supabaseUrl: envObj.VITE_SUPABASE_URL || '',
    hostname,
  });
}

export function isTurnstileConfigured(): boolean {
  return Boolean(getTurnstileSiteKey());
}

export interface TurnstileWidgetProps {
  action: string;
  onTokenChange: (token: string) => void;
  resetKey?: number;
}

export default function TurnstileWidget({ action, onTokenChange, resetKey = 0 }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onTokenChange);
  onTokenRef.current = onTokenChange;

  const siteKey = getTurnstileSiteKey();

  useEffect(() => {
    if (!siteKey || typeof window === 'undefined' || !containerRef.current) {
      return;
    }

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }

      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme: 'auto',
        size: 'flexible',
        appearance: 'interaction-only',
        callback: (token: string) => onTokenRef.current(token || ''),
        'expired-callback': () => onTokenRef.current(''),
        'error-callback': () => onTokenRef.current(''),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      let script = document.querySelector(`script[src="${TURNSTILE_SCRIPT_SRC}"]`) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', mountWidget, { once: true });
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action, resetKey]);

  if (!siteKey) return null;

  return <div ref={containerRef} className="my-2 min-h-[10px]" data-turnstile-action={action} />;
}
