// Konfigurasi endpoint Supabase Edge Function
window.APP_CONFIG = {
  API_URL: localStorage.getItem('SP_API_URL') || 'https://<PROJECT_REF>.supabase.co/functions/v1/staff-pendidik',
  SUPABASE_ANON_KEY: localStorage.getItem('SP_ANON_KEY') || 'REPLACE_WITH_SUPABASE_ANON_KEY',
  APP_NAME: 'Staff Pendidik',
  VERSION: 'Fase 1 (v2.0 - Supabase)'
};
