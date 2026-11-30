/**
 * FolioTrack Core Frontend Utilities
 * Shared helpers for API requests, HTML escaping, currency/percentage formatting, and logout.
 */
(function (global) {
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatEur(val, decimals = 0) {
    const num = Number(val) || 0;
    const d = Math.max(0, Number(decimals) || 0);
    const absVal = d === 0 ? Math.abs(Math.round(num)) : Math.abs(num);
    const sign = num < 0 ? '-' : '';
    return `${sign}€ ${absVal.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  }

  function formatPct(val, decimals = 2) {
    const num = Number(val) || 0;
    const d = Math.max(0, Number(decimals) || 0);
    const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    return `${sign}${Math.abs(num).toFixed(d).replace('.', ',')}%`;
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401 && !window.location.pathname.endsWith('/login.html')) {
      window.location.href = `/login.html?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    return res;
  }

  async function logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    localStorage.clear();
    window.location.href = '/login.html';
  }

  global.FolioCore = {
    escapeHtml,
    formatEur,
    formatPct,
    apiFetch,
    logout
  };
})(window);
