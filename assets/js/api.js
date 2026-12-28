window.SP_API = {
  getBaseUrl() {
    const fromStorage = localStorage.getItem('SP_API_URL') || '';
    const fromConfig = (window.APP_CONFIG && window.APP_CONFIG.API_URL) ? window.APP_CONFIG.API_URL : '';
    return (fromStorage || fromConfig).trim();
  },
  getAnonKey() {
    const fromStorage = localStorage.getItem('SP_ANON_KEY') || '';
    const fromConfig = (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_ANON_KEY) ? window.APP_CONFIG.SUPABASE_ANON_KEY : '';
    return (fromStorage || fromConfig).trim();
  },
  getToken() {
    return sessionStorage.getItem('SP_SESSION_TOKEN') || '';
  },
  setToken(token) {
    if (token) sessionStorage.setItem('SP_SESSION_TOKEN', token);
    else sessionStorage.removeItem('SP_SESSION_TOKEN');
  },
  async call(action, payload = {}) {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl || baseUrl.includes('REPLACE_WITH_DEPLOYMENT_ID') || baseUrl.includes('<PROJECT_REF>')) {
      throw new Error('URL Edge Function Supabase belum diatur. Buka Pengaturan Endpoint di halaman login.');
    }
    const isSupabase = baseUrl.includes('.supabase.co/functions/');
    const anonKey = this.getAnonKey();
    const headers = isSupabase
      ? {
          'Content-Type': 'application/json',
          ...(anonKey && !anonKey.includes('REPLACE_WITH_')
            ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
            : {})
        }
      : { 'Content-Type': 'text/plain;charset=utf-8' };

    const body = JSON.stringify({
      action,
      token: this.getToken(),
      payload
    });

    const res = await fetch(baseUrl, {
      method: 'POST',
      headers,
      body
    });

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Respons server tidak valid: ' + text.slice(0, 180));
    }
    if (!json.ok) {
      const err = new Error(json.error || 'Terjadi kesalahan pada server.');
      err.code = json.code || 'API_ERROR';
      throw err;
    }
    return json.data;
  }
};
