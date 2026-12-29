// Konfigurasi endpoint Supabase Edge Function
window.APP_CONFIG = {
  API_URL: localStorage.getItem('SP_API_URL') || 'https://gwurhxgqevcptmnauade.supabase.co/functions/v1/staff_pendidik',
  SUPABASE_ANON_KEY: localStorage.getItem('SP_ANON_KEY') || 'sb_publishable_bXWRWm5ZVweVpJLYYmROsg_t3eAtA4W',
  APP_NAME: 'Staff Pendidik',
  VERSION: 'Fase 1 (v2.0 - Supabase)'
};
