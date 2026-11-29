/**
 * Determina si una cadena corresponde a una referencia válida de Firebase Storage
 * (URL de producción, URL de Storage Emulator local, gs:// o ruta relativa de carpeta).
 * @param {string | null | undefined} value
 * @param {string} [folderPrefix]
 * @returns {boolean}
 */
export function isFirebaseStorageUrlOrPath(value, folderPrefix = '') {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  const isLocalStorageEmulatorUrl = /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/v0\/b\//.test(trimmed);

  return (
    trimmed.includes('firebasestorage.googleapis.com') ||
    isLocalStorageEmulatorUrl ||
    trimmed.startsWith('gs://') ||
    (folderPrefix ? trimmed.startsWith(`${folderPrefix}/`) : false)
  );
}
