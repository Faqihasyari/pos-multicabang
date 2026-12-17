/// <reference types="vite/client" />

/**
 * Configures global API base URL and ensures HttpOnly session cookies
 * are sent (`credentials: 'include'`) across same-origin and split Vercel/Coolify origins.
 */
export function installApiBaseUrl() {
  if (typeof window === 'undefined') return;
  const rawBase = (import.meta.env?.VITE_API_URL || '').trim().replace(/\/+$/, '');

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const nextInit: RequestInit = { credentials: 'include', ...init };

    if (typeof input === 'string' && (input === '/api' || input.startsWith('/api/'))) {
      const target = rawBase ? `${rawBase}${input}` : input;
      return originalFetch(target, nextInit);
    }
    if (input instanceof Request) {
      const url = new URL(input.url);
      if (url.origin === window.location.origin && (url.pathname === '/api' || url.pathname.startsWith('/api/'))) {
        const targetUrl = rawBase ? `${rawBase}${url.pathname}${url.search}` : input.url;
        const rewritten = new Request(targetUrl, {
          method: input.method,
          headers: input.headers,
          body: input.body,
          credentials: 'include',
        });
        return originalFetch(rewritten, init);
      }
    }
    return originalFetch(input, init);
  };
}
