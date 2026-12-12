const rawBaseUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export const API_BASE = rawBaseUrl ? `${rawBaseUrl}/api` : '/api';

export async function parseJsonSafe(res) {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJsonContent = contentType.includes('application/json') || contentType.includes('+json');
  const text = await res.text();

  if (!text || !text.trim()) {
    if (!res.ok) {
      throw new Error(`Server error (Status ${res.status}${res.statusText ? `: ${res.statusText}` : ''}).`);
    }
    return {};
  }

  if (isJsonContent) {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Server returned invalid JSON (Status ${res.status}).`);
    }
  }

  try {
    return JSON.parse(text);
  } catch {
    if (!res.ok) {
      throw new Error(`Server error (Status ${res.status}). Please verify the backend service is running.`);
    }
    throw new Error(`Expected JSON response from server (Status ${res.status}).`);
  }
}
