/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly PROD: boolean;
  readonly DEV: boolean;
  readonly MODE: string;
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_APP_NAME?: string;
  readonly VITE_APP_ENV?: 'development' | 'staging' | 'production';
  readonly VITE_WHATSAPP_API_URL: string;
  readonly VITE_WHATSAPP_OTP_TEMPLATE: string;
  readonly VITE_ENABLE_DUMMY_OTP?: string;
  readonly VITE_ENABLE_DEMO_AUTH?: string;
  readonly VITE_ENABLE_AGRIDOOT_DEMO_MODE?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
