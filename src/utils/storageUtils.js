/**
 * Determina si una cadena corresponde a una referencia válida de Firebase Storage
 * (URL de producción, URL de Storage Emulator local, gs:// o ruta relativa de carpeta)
 * y, cuando se indica `folderPrefix`, verifica que el objeto pertenezca realmente a esa carpeta.
 * @param {string | null | undefined} value
 * @param {string} [folderPrefix]
 * @returns {boolean}
 */
export function isFirebaseStorageUrlOrPath(value, folderPrefix = '') {
  const objectPath = extractStorageObjectPath(value);
  if (!objectPath) return false;

  const segments = objectPath.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('\\'))) {
    return false;
  }

  if (folderPrefix) {
    return segments.length === 2 && segments[0] === folderPrefix;
  }
  return true;
}

export const STORAGE_IMAGE_SLOTS = Object.freeze(['a', 'b']);

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9_-]+$/;
const VERSIONED_FILENAME_REGEX = /^([a-zA-Z0-9_-]+)_cover_(a|b)_([a-zA-Z0-9_-]+)$/;

function assertValidSegment(value, label) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || !SAFE_SEGMENT_REGEX.test(value)) {
    throw new Error(`Argumento inválido para ${label}: debe contener solo caracteres alfanuméricos, guiones o guiones bajos.`);
  }
  return value;
}

/**
 * Valida que el slot lógico sea exactamente 'a' o 'b'.
 * @param {string} slot
 * @returns {'a' | 'b'}
 */
export function assertValidImageSlot(slot) {
  if (slot !== 'a' && slot !== 'b') {
    throw new Error(`Slot inválido "${slot}": solo se permite 'a' o 'b'.`);
  }
  return slot;
}

function defaultUuidGenerator() {
  if (typeof globalThis?.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  throw new Error('No hay generador UUID disponible en este entorno.');
}

/**
 * Genera y valida un identificador único de versión para rutas físicas de Storage.
 * Requiere `globalThis.crypto.randomUUID()` (en navegadores solo está disponible en
 * contextos seguros HTTPS o localhost/127.0.0.1; en HTTP por IP LAN falla de forma segura).
 * Permite inyectar un generador determinista en pruebas unitarias.
 * @param {() => string} [uuidGenerator]
 * @returns {string}
 */
export function generateImageVersionId(uuidGenerator = defaultUuidGenerator) {
  if (typeof uuidGenerator !== 'function') {
    throw new Error('El generador de versionId debe ser una función.');
  }
  const generated = uuidGenerator();
  return assertValidSegment(generated, 'versionId');
}

/**
 * Extrae la ruta real del objeto dentro de Firebase Storage a partir de una URL
 * de descarga (producción o emulador), una URI gs:// o una ruta relativa de Storage.
 * Rechaza explícitamente esquemas incompatibles (data:, blob:, file:, etc.),
 * URLs externas, assets estáticos (/...) o valores vacíos.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function extractStorageObjectPath(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('/')) return null;
  if (/^(?:data|blob):/i.test(trimmed)) return null;

  if (trimmed.startsWith('gs://')) {
    const withoutScheme = trimmed.slice(5);
    const slashIdx = withoutScheme.indexOf('/');
    if (slashIdx <= 0) return null;
    const objectPath = withoutScheme.slice(slashIdx + 1).split(/[?#]/)[0];
    return objectPath || null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const isFirebaseHost = parsed.hostname === 'firebasestorage.googleapis.com';
      const isEmulatorHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      if (!isFirebaseHost && !isEmulatorHost) {
        return null;
      }
      const match = parsed.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/);
      if (!match) return null;
      const decoded = decodeURIComponent(match[1]);
      return decoded || null;
    } catch {
      return null;
    }
  }

  // Rechazar cualquier otro esquema URI (file:, ftp:, javascript:, etc.)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }

  return trimmed.split(/[?#]/)[0] || null;
}

/**
 * Analiza una URL o ruta de Storage y devuelve sus componentes si cumple el formato
 * versionado `{folder}/{docId}_cover_{a|b}_{versionId}`.
 * @param {string | null | undefined} value
 * @returns {{ folder: string, docId: string, slot: 'a' | 'b', versionId: string, path: string } | null}
 */
export function parseVersionedStoragePath(value) {
  const objectPath = extractStorageObjectPath(value);
  if (!objectPath) return null;

  const segments = objectPath.split('/');
  if (segments.length !== 2) return null;

  const [folder, fileName] = segments;
  if (!SAFE_SEGMENT_REGEX.test(folder)) return null;

  const match = fileName.match(VERSIONED_FILENAME_REGEX);
  if (!match) return null;

  const [, docId, slot, versionId] = match;
  return {
    folder,
    docId,
    slot,
    versionId,
    path: `${folder}/${fileName}`,
  };
}

/**
 * Selecciona el siguiente slot lógico ('a' o 'b') inspeccionando la ruta real de la imagen actual.
 * Los servicios deben proporcionar siempre `{ folder, docId }` para evitar ambigüedades entre recursos.
 * @param {string | null | undefined} currentImage
 * @param {{ folder?: string, docId?: string }} [options]
 * @returns {'a' | 'b'}
 */
export function selectNextImageSlot(currentImage, options = {}) {
  const { folder, docId } = options;
  if (folder !== undefined) assertValidSegment(folder, 'folder');
  if (docId !== undefined) assertValidSegment(docId, 'docId');

  const parsed = parseVersionedStoragePath(currentImage);
  if (!parsed) return 'a';
  if (folder !== undefined && parsed.folder !== folder) return 'a';
  if (docId !== undefined && parsed.docId !== docId) return 'a';

  return parsed.slot === 'a' ? 'b' : 'a';
}

/**
 * Construye una ruta física única con formato `{folder}/{docId}_cover_{slot}_{versionId}`.
 * @param {{ folder: string, docId: string, slot: 'a' | 'b', versionId?: string, generateVersionId?: () => string }} params
 * @returns {string}
 */
export function buildVersionedStoragePath({
  folder,
  docId,
  slot,
  versionId,
  generateVersionId,
} = {}) {
  const safeFolder = assertValidSegment(folder, 'folder');
  const safeDocId = assertValidSegment(docId, 'docId');
  const safeSlot = assertValidImageSlot(slot);
  const safeVersionId = versionId !== undefined
    ? assertValidSegment(versionId, 'versionId')
    : generateImageVersionId(generateVersionId);

  return `${safeFolder}/${safeDocId}_cover_${safeSlot}_${safeVersionId}`;
}

/**
 * Resuelve en una sola operación pura el siguiente slot lógico, el versionId único
 * y la ruta física destino sin ejecutar efectos secundarios en Firebase.
 * Los servicios deben proporcionar siempre `folder` y `docId`.
 * @param {{ currentImage?: string | null, folder: string, docId: string, versionId?: string, generateVersionId?: () => string }} params
 * @returns {{ slot: 'a' | 'b', versionId: string, path: string }}
 */
export function resolveNextVersionedImageTarget({
  currentImage = null,
  folder,
  docId,
  versionId,
  generateVersionId,
} = {}) {
  const safeFolder = assertValidSegment(folder, 'folder');
  const safeDocId = assertValidSegment(docId, 'docId');
  const slot = selectNextImageSlot(currentImage, { folder: safeFolder, docId: safeDocId });
  const resolvedVersionId = versionId !== undefined
    ? assertValidSegment(versionId, 'versionId')
    : generateImageVersionId(generateVersionId);

  return {
    slot,
    versionId: resolvedVersionId,
    path: buildVersionedStoragePath({
      folder: safeFolder,
      docId: safeDocId,
      slot,
      versionId: resolvedVersionId,
    }),
  };
}
