/**
 * Formatea un precio de curso únicamente cuando representa un valor válido (incluyendo 0).
 * Retorna '' cuando el precio es nulo, indefinido, vacío o no numérico, evitando precios ficticios.
 * @param {unknown} rawPrice
 * @returns {string}
 */
export function formatDisplayCoursePrice(rawPrice) {
  if (rawPrice === null || rawPrice === undefined) return '';

  if (typeof rawPrice === 'number') {
    if (!Number.isFinite(rawPrice) || rawPrice < 0) return '';
    return String(rawPrice);
  }

  if (typeof rawPrice === 'string') {
    const trimmed = rawPrice.trim();
    if (!trimmed) return '';
    // Exige al menos un dígito y rechaza valores negativos explícitos
    if (!/\d/.test(trimmed) || /^-\s*\d/.test(trimmed)) return '';
    return trimmed;
  }

  return '';
}

/**
 * Convierte un precio de curso válido a número decimal (MXN).
 * Retorna null cuando está vacío, es inválido o negativo.
 * @param {unknown} rawPrice
 * @returns {number | null}
 */
export function parseNumericCoursePrice(rawPrice) {
  const formatted = formatDisplayCoursePrice(rawPrice);
  if (formatted === '') return null;

  if (typeof rawPrice === 'number') {
    return Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null;
  }

  // Eliminar símbolo $, comas de miles, espacios y sufijos de moneda (ej. MXN)
  const normalized = formatted
    .replace(/\bmxn\b/gi, '')
    .replace(/[$,\s]/g, '')
    .trim();

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
