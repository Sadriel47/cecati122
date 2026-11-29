export const COURSE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const COURSE_IMAGE_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Valida tipo MIME y tamaño de una imagen antes de subirla a Firebase Storage.
 * @param {File | null | undefined} file
 * @returns {{ isValid: boolean, error: string | null }}
 */
export function validateCourseImageFile(file) {
  if (!file || typeof file !== 'object') {
    return { isValid: false, error: 'Archivo de imagen inválido.' };
  }
  const mime = String(file.type || '').toLowerCase();
  if (!COURSE_IMAGE_ALLOWED_TYPES.includes(mime)) {
    return {
      isValid: false,
      error: 'Formato no compatible. Usa una imagen JPG, PNG o WebP.',
    };
  }
  if (typeof file.size !== 'number' || file.size <= 0) {
    return { isValid: false, error: 'El archivo de imagen está vacío o corrupto.' };
  }
  if (file.size > COURSE_IMAGE_MAX_BYTES) {
    return {
      isValid: false,
      error: 'La imagen supera el límite permitido de 5 MB.',
    };
  }
  return { isValid: true, error: null };
}

export function isValidImageSrc(src) {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function resolveSmartImageState({
  src,
  alt = '',
  hasError = false,
  className = '',
  fallbackClassName = '',
  fallbackIcon = 'ri-image-line',
  fallbackLabel = '',
}) {
  const canRenderImg = isValidImageSrc(src) && !hasError;
  if (canRenderImg) {
    return {
      mode: 'img',
      src: src.trim(),
      alt,
      className,
    };
  }

  return {
    mode: 'fallback',
    role: 'img',
    ariaLabel: alt || fallbackLabel || 'Imagen no disponible',
    fallbackIcon,
    containerClassName: `flex items-center justify-center bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 select-none ${fallbackClassName || className}`,
  };
}
