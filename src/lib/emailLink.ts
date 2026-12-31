// The default Supabase browser flow and HashRouter both use the URL fragment.
// Consume email callbacks once, before mounting the router. Never log the URL.
export type EmailLink =
  { kind: 'signup' | 'recovery'; access_token: string; refresh_token: string } | { kind: 'invalid' };
export function readLink(url: URL): EmailLink | null {
  const hash = new URLSearchParams(url.hash.slice(1));
  const query = url.searchParams;
  const fields = [
    'access_token',
    'refresh_token',
    'error',
    'error_code',
    'error_description',
    'token_hash',
    'code',
  ];
  if (!fields.some((k) => hash.has(k) || query.has(k)) && !hash.has('type')) return null;
  if (['error', 'error_code', 'error_description'].some((k) => hash.has(k) || query.has(k)))
    return { kind: 'invalid' };
  const kind = hash.get('type'),
    access_token = hash.get('access_token'),
    refresh_token = hash.get('refresh_token');
  if ((kind !== 'signup' && kind !== 'recovery') || !access_token || !refresh_token) return { kind: 'invalid' };
  return { kind, access_token, refresh_token };
}
export const emailReturnUrl = () => window.location.origin + '/';
