import { auth } from '../firebase';

export async function getFirebaseIdTokenSafe(): Promise<string> {
  try {
    if (!auth.currentUser) return '';
    return await auth.currentUser.getIdToken();
  } catch {
    return '';
  }
}

export async function getFirebaseAuthHeaders(extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
  const token = await getFirebaseIdTokenSafe();
  return {
    ...(extraHeaders || {}),
    ...(token
      ? {
          Authorization: `Bearer ${token}`,
          'X-Firebase-Auth': token,
        }
      : {}),
  };
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = await getFirebaseIdTokenSafe();
  const headers = new Headers(init.headers || undefined);
  if (token) {
    if (!headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (!headers.has('X-Firebase-Auth')) {
      headers.set('X-Firebase-Auth', token);
    }
  }
  return fetch(input, { ...init, headers });
}

export async function resolveProtectedApiUrl(url: string): Promise<string> {
  if (!url || !url.startsWith('/api/')) return url;
  const token = await getFirebaseIdTokenSafe();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

export async function downloadAuthenticatedFile(url: string, filename: string): Promise<void> {
  const res = await authFetch(url);
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
