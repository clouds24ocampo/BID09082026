/**
 * Security validation helpers for URLs, data URLs, and uploaded raster images.
 * Prevents Stored XSS (via image/svg+xml, text/html, javascript: URLs) and
 * unintended outbound fetch/SSRF requests when hosted online.
 */

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_PDF_DATA_URL_RE = /^data:application\/pdf(?:;charset=[^;]+)?;base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_RASTER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

/** True only for base64 raster images (PNG/JPEG/WebP/GIF). Explicitly rejects SVG, HTML, and scripts. */
export function isSafeRasterImageDataUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  return SAFE_RASTER_DATA_URL_RE.test(url.trim());
}

/** True only for safe local/in-memory resources that fetch() is allowed to read (blob:, safe data:, or same-origin relative path). */
export function isSafeLocalFetchUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return true;
  if (SAFE_PDF_DATA_URL_RE.test(trimmed) || SAFE_RASTER_DATA_URL_RE.test(trimmed)) return true;
  // Same-origin relative path only (reject protocol-relative "//evil.com" and any scheme like "http:", "https:", "javascript:")
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('\\')) return true;
  return false;
}

/** True only for valid HTTPS external URLs (rejects javascript:, data:, file:, http:). */
export function isSafeExternalHttpsUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Validates an uploaded image File object, explicitly blocking SVG / scriptable image types. */
export function isSafeRasterImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.includes('svg') || name.endsWith('.svg') || name.endsWith('.svgz')) return false;
  if (mime) return SAFE_RASTER_MIME_TYPES.has(mime);
  return /\.(?:png|jpe?g|webp|gif)$/i.test(name);
}

/** True only when the app is running locally on loopback/Electron (never true on a public online domain). */
export function isLocalLoopbackOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || window.location.protocol === 'file:';
}
