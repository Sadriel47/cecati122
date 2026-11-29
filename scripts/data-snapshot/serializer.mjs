import crypto from 'node:crypto';
import { isFirebaseStorageUrlOrPath } from '../../src/utils/storageUtils.js';

/**
 * Elimina tokens de descarga o parámetros sensibles de URLs antes de registrar en manifiestos o logs.
 * @param {string} rawUrl
 * @returns {string}
 */
export function stripDownloadTokens(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('token')) {
      parsed.searchParams.delete('token');
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&])token=[^&#]*/gi, '$1').replace(/[?&]$/, '');
  }
}

/**
 * Extrae el path lógico de Storage a partir de URL Firebase Storage, gs:// o ruta relativa.
 * @param {string} rawRef
 * @returns {string | null}
 */
export function extractStoragePath(rawRef) {
  if (!rawRef || typeof rawRef !== 'string') return null;
  const trimmed = rawRef.trim();

  if (trimmed.startsWith('gs://')) {
    const withoutScheme = trimmed.slice(5);
    const slashIdx = withoutScheme.indexOf('/');
    return slashIdx >= 0 ? withoutScheme.slice(slashIdx + 1) : null;
  }

  if (/^(courses|posts|testimonials)\//.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const oMarker = '/o/';
    const idx = parsed.pathname.indexOf(oMarker);
    if (idx >= 0) {
      return decodeURIComponent(parsed.pathname.slice(idx + oMarker.length));
    }
  } catch {
    // No es URL absoluta
  }

  return null;
}

/**
 * Clasifica una referencia de imagen en Firestore sin incluir tokens sensibles.
 * @param {string | null | undefined} value
 * @returns {{ kind: 'firebase_storage' | 'local_asset' | 'external_url' | 'none', sanitizedRef: string | null, storagePath: string | null }}
 */
export function classifyImageReference(value) {
  if (!value || typeof value !== 'string' || !value.trim()) {
    return { kind: 'none', sanitizedRef: null, storagePath: null };
  }

  const trimmed = value.trim();
  const isStorage =
    isFirebaseStorageUrlOrPath(trimmed, 'courses') ||
    isFirebaseStorageUrlOrPath(trimmed, 'posts') ||
    isFirebaseStorageUrlOrPath(trimmed, 'testimonials');

  if (isStorage) {
    return {
      kind: 'firebase_storage',
      sanitizedRef: stripDownloadTokens(trimmed),
      storagePath: extractStoragePath(trimmed),
    };
  }

  if (trimmed.startsWith('/')) {
    return {
      kind: 'local_asset',
      sanitizedRef: trimmed,
      storagePath: null,
    };
  }

  return {
    kind: 'external_url',
    sanitizedRef: stripDownloadTokens(trimmed),
    storagePath: null,
  };
}

/**
 * Serializa valores de Firestore preservando Timestamp, Date y estructuras anidadas.
 * @param {unknown} value
 * @returns {unknown}
 */
export function serializeFirestoreValue(value) {
  if (value === null || value === undefined) return value;

  if (typeof value === 'object') {
    if (typeof value.toDate === 'function' && typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') {
      return {
        __type: 'Timestamp',
        seconds: value.seconds,
        nanoseconds: value.nanoseconds,
      };
    }

    if (value instanceof Date) {
      const ms = value.getTime();
      return {
        __type: 'Timestamp',
        seconds: Math.floor(ms / 1000),
        nanoseconds: (ms % 1000) * 1_000_000,
      };
    }

    if (Array.isArray(value)) {
      return value.map((item) => serializeFirestoreValue(item));
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }

  return value;
}

/**
 * Reconstruye valores serializados de Firestore (convirtiendo __type: 'Timestamp' mediante la clase Timestamp).
 * @param {unknown} value
 * @param {{ fromMillis?: Function, new(s: number, ns: number): unknown }} TimestampClass
 * @returns {unknown}
 */
export function deserializeFirestoreValue(value, TimestampClass) {
  if (value === null || value === undefined) return value;

  if (Array.isArray(value)) {
    return value.map((item) => deserializeFirestoreValue(item, TimestampClass));
  }

  if (typeof value === 'object') {
    if (
      value.__type === 'Timestamp' &&
      typeof value.seconds === 'number' &&
      typeof value.nanoseconds === 'number'
    ) {
      if (TimestampClass) {
        return new TimestampClass(value.seconds, value.nanoseconds);
      }
      return new Date(value.seconds * 1000 + Math.floor(value.nanoseconds / 1_000_000));
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deserializeFirestoreValue(v, TimestampClass);
    }
    return out;
  }

  return value;
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function verifySha256(input, expectedHex) {
  return sha256Hex(input) === expectedHex;
}
