export const ALLOWED_IMAGE_WIDTHS = [400, 640, 800, 1280];
export const DEFAULT_IMAGE_WIDTH = 800;
export const DEFAULT_IMAGE_QUALITY = 75;
export const DEFAULT_SRCSET_WIDTHS = [400, 640, 800];

/**
 * Ajusta un ancho solicitado al valor permitido inmediatamente superior en [400, 640, 800, 1280]
 * o al máximo (1280). Valores inválidos retornan DEFAULT_IMAGE_WIDTH (800).
 */
export function normalizeDiscreteWidth(width) {
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    return DEFAULT_IMAGE_WIDTH;
  }
  for (const allowed of ALLOWED_IMAGE_WIDTHS) {
    if (width <= allowed) return allowed;
  }
  return ALLOWED_IMAGE_WIDTHS[ALLOWED_IMAGE_WIDTHS.length - 1];
}

/**
 * Normaliza la calidad en el rango [1, 100]; valores inválidos usan 75.
 */
export function normalizeQuality(quality) {
  if (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 1 || quality > 100) {
    return DEFAULT_IMAGE_QUALITY;
  }
  return Math.round(quality);
}

/**
 * Verifica que el valor sea una URL http/https cuyo hostname normalizado sea exactamente images.unsplash.com.
 */
export function isOptimizableUnsplashUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    return parsed.hostname.toLowerCase() === 'images.unsplash.com';
  } catch {
    return false;
  }
}

/**
 * Normaliza al renderizar URLs de images.unsplash.com (w discreto, q y auto=format),
 * conservando parámetros existentes (ixid, ixlib, fit, crop) y fragmento (#hash),
 * eliminando `h` al fijar `w` para no deformar la proporción.
 * Cualquier otro valor se devuelve exactamente sin cambios.
 */
export function optimizeImageUrl(rawUrl, { width = DEFAULT_IMAGE_WIDTH, quality = DEFAULT_IMAGE_QUALITY } = {}) {
  if (!isOptimizableUnsplashUrl(rawUrl)) {
    return rawUrl;
  }

  const parsed = new URL(rawUrl.trim());
  const targetWidth = normalizeDiscreteWidth(width);
  const targetQuality = normalizeQuality(quality);

  parsed.searchParams.delete('h');
  parsed.searchParams.set('w', String(targetWidth));
  parsed.searchParams.set('q', String(targetQuality));
  parsed.searchParams.set('auto', 'format');

  return parsed.toString();
}

/**
 * Genera `srcSet` para URLs optimizables de images.unsplash.com; retorna undefined para el resto.
 */
export function buildImageSrcSet(rawUrl, widths = DEFAULT_SRCSET_WIDTHS, quality = DEFAULT_IMAGE_QUALITY) {
  if (!isOptimizableUnsplashUrl(rawUrl)) {
    return undefined;
  }

  const normalizedWidths = Array.from(
    new Set((Array.isArray(widths) && widths.length ? widths : DEFAULT_SRCSET_WIDTHS).map(normalizeDiscreteWidth))
  ).sort((a, b) => a - b);

  return normalizedWidths
    .map((w) => `${optimizeImageUrl(rawUrl, { width: w, quality })} ${w}w`)
    .join(', ');
}

/**
 * Resuelve atributos de renderizado para SmartImage (puro y verificable en pruebas unitarias).
 */
export function resolveSmartImageRenderProps({
  src,
  priority = false,
  retryOriginal = false,
  imageWidth = DEFAULT_IMAGE_WIDTH,
  imageQuality = DEFAULT_IMAGE_QUALITY,
  width,
  height,
  sizes,
  srcSet,
  loading,
  decoding,
  fetchPriority,
} = {}) {
  const trimmedRaw = typeof src === 'string' ? src.trim() : src;
  const optimizedSrc = !retryOriginal
    ? optimizeImageUrl(trimmedRaw, { width: imageWidth, quality: imageQuality })
    : trimmedRaw;

  const canRetryOriginal = !retryOriginal && typeof trimmedRaw === 'string' && optimizedSrc !== trimmedRaw;

  const resolvedSrcSet = retryOriginal
    ? undefined
    : (srcSet !== undefined ? srcSet : buildImageSrcSet(trimmedRaw, undefined, imageQuality));

  const resolvedLoading = loading ?? (priority ? 'eager' : 'lazy');
  const resolvedDecoding = decoding ?? 'async';
  const resolvedFetchPriority = fetchPriority ?? (priority ? 'high' : undefined);

  return {
    effectiveSrc: optimizedSrc,
    canRetryOriginal,
    imgAttributes: {
      loading: resolvedLoading,
      decoding: resolvedDecoding,
      ...(resolvedFetchPriority ? { fetchPriority: resolvedFetchPriority } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(sizes !== undefined ? { sizes } : {}),
      ...(resolvedSrcSet !== undefined ? { srcSet: resolvedSrcSet } : {}),
    },
  };
}
