import { normalizeText } from './searchUtils.js';

/**
 * Mapeo temporal de valores legacy `course.category` hacia IDs de las nuevas categorías.
 * Solo se usa cuando un curso aún no cuenta con `specialtyId`.
 */
export const LEGACY_CATEGORY_MAP = {
  automotriz: 'industrial-y-mantenimiento',
  estilismo: 'estilismo-y-belleza',
  textil: 'textil-y-confeccion',
  tecnologia: 'tecnologia',
  administracion: 'administracion',
  gastronomia: 'gastronomia',
  idiomas: 'idiomas',
};

/**
 * Mapeo temporal de valores legacy `course.category` hacia `specialtyId`
 * exclusivamente para casos 1 a 1 sin ambigüedad.
 * Los casos ambiguos ('administracion', 'estilismo') no se auto-asignan.
 */
export const LEGACY_UNAMBIGUOUS_SPECIALTY_MAP = {
  automotriz: 'mantenimiento-automotriz',
  textil: 'confeccion-prendas-vestir',
  tecnologia: 'tecnologia-informatica',
  gastronomia: 'alimentos-bebidas',
  idiomas: 'ingles',
};

/**
 * Genera un slug estable válido a partir de un texto.
 * @param {string} value
 * @returns {string}
 */
export function toCatalogSlug(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Valida si un slug/ID cumple el formato permitido.
 * @param {string} slug
 * @returns {boolean}
 */
export function isValidCatalogSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 2 && slug.length <= 80;
}

/**
 * Valida los datos de una categoría antes de guardar.
 * @param {Object} data
 * @param {boolean} isNew
 * @returns {{ isValid: boolean, errors: string[], normalized: Object }}
 */
export function validateCategoryData(data = {}, isNew = false) {
  const errors = [];
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const rawSlug = data.slug || data.id || name;
  const slug = toCatalogSlug(rawSlug);
  const icon = typeof data.icon === 'string' && data.icon.trim() ? data.icon.trim() : 'ri-folder-line';
  const order = Number.isFinite(Number(data.order)) ? Math.max(1, Math.trunc(Number(data.order))) : 1;
  const active = data.active !== undefined ? Boolean(data.active) : true;

  if (name.length < 2 || name.length > 80) {
    errors.push('El nombre de la categoría debe tener entre 2 y 80 caracteres.');
  }

  if (isNew && !isValidCatalogSlug(slug)) {
    errors.push('El identificador/slug de la categoría es inválido.');
  }

  if (data.id && data.slug && data.id !== data.slug) {
    errors.push('El id y el slug de la categoría deben coincidir.');
  }

  return {
    isValid: errors.length === 0,
    errors,
    normalized: {
      id: data.id || slug,
      slug: data.id || slug,
      name,
      icon,
      order,
      active,
    },
  };
}

/**
 * Valida los datos de una especialidad antes de guardar.
 * @param {Object} data
 * @param {Array<Object>} categories
 * @param {boolean} isNew
 * @returns {{ isValid: boolean, errors: string[], normalized: Object }}
 */
export function validateSpecialtyData(data = {}, categories = [], isNew = false) {
  const errors = [];
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const shortLabel = typeof data.shortLabel === 'string' && data.shortLabel.trim()
    ? data.shortLabel.trim()
    : name;
  const rawSlug = data.slug || data.id || name;
  const slug = toCatalogSlug(rawSlug);
  const categoryId = typeof data.categoryId === 'string' ? data.categoryId.trim() : '';
  const icon = typeof data.icon === 'string' && data.icon.trim() ? data.icon.trim() : 'ri-book-open-line';
  const order = Number.isFinite(Number(data.order)) ? Math.max(1, Math.trunc(Number(data.order))) : 1;
  const active = data.active !== undefined ? Boolean(data.active) : true;
  const keywords = Array.isArray(data.keywords)
    ? data.keywords.map((k) => String(k).trim()).filter(Boolean)
    : [];

  if (name.length < 2 || name.length > 100) {
    errors.push('El nombre de la especialidad debe tener entre 2 y 100 caracteres.');
  }

  if (isNew && !isValidCatalogSlug(slug)) {
    errors.push('El identificador/slug de la especialidad es inválido.');
  }

  if (data.id && data.slug && data.id !== data.slug) {
    errors.push('El id y el slug de la especialidad deben coincidir.');
  }

  if (Array.isArray(data.categoryIds)) {
    errors.push('Una especialidad solo puede pertenecer a una categoría.');
  }

  if (!categoryId) {
    errors.push('La especialidad debe pertenecer a una categoría.');
  } else if (Array.isArray(categories) && categories.length > 0) {
    const exists = categories.some((c) => c.id === categoryId);
    if (!exists) {
      errors.push(`La categoría "${categoryId}" no existe.`);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    normalized: {
      id: data.id || slug,
      slug: data.id || slug,
      name,
      shortLabel,
      categoryId,
      icon,
      keywords,
      order,
      active,
      provisional: Boolean(data.provisional),
    },
  };
}

/**
 * Valida una lista de IDs para reordenamiento (sin vacíos ni duplicados).
 * @param {string[]} orderedIds
 * @returns {{ isValid: boolean, error: string|null, cleanIds: string[] }}
 */
export function validateReorderIds(orderedIds) {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { isValid: false, error: 'Se requiere una lista no vacía de IDs para reordenar.', cleanIds: [] };
  }

  const cleanIds = [];
  for (const rawId of orderedIds) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      return { isValid: false, error: 'La lista de reordenamiento contiene un identificador vacío o inválido.', cleanIds: [] };
    }
    cleanIds.push(rawId.trim());
  }

  if (new Set(cleanIds).size !== cleanIds.length) {
    return { isValid: false, error: 'La lista de reordenamiento contiene identificadores duplicados.', cleanIds: [] };
  }

  return { isValid: true, error: null, cleanIds };
}

/**
 * Devuelve claves legacy ambiguas asociadas a una categoría (sin mapeo 1 a 1 de especialidad).
 * @param {string} categoryId
 * @returns {string[]}
 */
export function getAmbiguousLegacyKeysForCategory(categoryId) {
  const ambiguous = {
    administracion: ['administracion'],
    'salud-y-educacion': ['administracion'],
    'estilismo-y-belleza': ['estilismo'],
  };
  return ambiguous[categoryId] || [];
}

/**
 * Valida la selección de especialidad al crear o editar un curso.
 * @param {string} specialtyId
 * @param {Array<Object>} specialties
 * @param {Array<Object>} categories
 * @param {string|null} [existingCourseSpecialtyId=null]
 * @returns {{ isValid: boolean, error: string|null, specialty: Object|null, category: Object|null }}
 */
export function validateCourseSpecialtySelection(
  specialtyId,
  specialties = [],
  categories = [],
  existingCourseSpecialtyId = null
) {
  if (!specialtyId || typeof specialtyId !== 'string' || !specialtyId.trim()) {
    return {
      isValid: false,
      error: 'Debes seleccionar una especialidad válida para el curso.',
      specialty: null,
      category: null,
    };
  }

  const cleanId = specialtyId.trim();
  const specialty = specialties.find((s) => s.id === cleanId) || null;
  if (!specialty) {
    return {
      isValid: false,
      error: `La especialidad "${cleanId}" no existe en el catálogo.`,
      specialty: null,
      category: null,
    };
  }

  const category = categories.find((c) => c.id === specialty.categoryId) || null;
  if (!category) {
    return {
      isValid: false,
      error: 'La especialidad seleccionada no tiene una categoría válida.',
      specialty,
      category: null,
    };
  }

  const isKeepingExisting = existingCourseSpecialtyId && existingCourseSpecialtyId === cleanId;
  if (!isKeepingExisting && (!specialty.active || !category.active)) {
    return {
      isValid: false,
      error: 'No puedes asignar un curso a una especialidad o categoría inactiva.',
      specialty,
      category,
    };
  }

  return { isValid: true, error: null, specialty, category };
}

/**
 * Filtra cursos combinando visibilidad pública, categoría, especialidad y término de búsqueda.
 * @param {Array<Object>} courses
 * @param {Object} options
 * @returns {Array<Object>}
 */
export function filterCoursesByCatalog(
  courses = [],
  {
    category = 'todos',
    specialty = 'todas',
    searchTerm = '',
    specialties = [],
    categories = [],
    publicOnly = true,
    matchesSearchFn = null,
  } = {}
) {
  return courses.filter((course) => {
    if (publicOnly && !isCoursePubliclyVisible(course, specialties, categories)) {
      return false;
    }

    if (category && category !== 'todos') {
      const resolvedCat = resolveCourseCategory(course, specialties, categories);
      if (!resolvedCat || resolvedCat.id !== category) {
        return false;
      }
    }

    if (specialty && specialty !== 'todas') {
      const resolvedSpec = resolveCourseSpecialty(course, specialties);
      if (!resolvedSpec || resolvedSpec.id !== specialty) {
        return false;
      }
    }

    if (searchTerm && searchTerm.trim() !== '' && typeof matchesSearchFn === 'function') {
      return matchesSearchFn(course, searchTerm, { specialties, categories });
    }

    return true;
  });
}

/**
 * Ordena entidades por `order` ascendente y luego alfabéticamente por `name`.
 * @param {Array<Object>} items
 * @returns {Array<Object>}
 */
export function sortCatalogItems(items = []) {
  return [...items].sort((a, b) => {
    const orderA = Number.isFinite(Number(a?.order)) ? Number(a.order) : 9999;
    const orderB = Number.isFinite(Number(b?.order)) ? Number(b.order) : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'es');
  });
}

/**
 * Resuelve la especialidad de un curso usando `specialtyId` y fallback legacy no ambiguo.
 * @param {Object|null} course
 * @param {Array<Object>} specialties
 * @returns {Object|null}
 */
export function resolveCourseSpecialty(course, specialties = []) {
  if (!course || !Array.isArray(specialties) || specialties.length === 0) return null;

  if (course.specialtyId) {
    return specialties.find((s) => s.id === course.specialtyId) || null;
  }

  const legacyKey = normalizeText(course.category);
  const mappedSpecialtyId = LEGACY_UNAMBIGUOUS_SPECIALTY_MAP[legacyKey];
  if (!mappedSpecialtyId) return null;

  return specialties.find((s) => s.id === mappedSpecialtyId) || null;
}

/**
 * Resuelve la categoría de un curso a partir de su especialidad o del mapeo legacy.
 * @param {Object|null} course
 * @param {Array<Object>} specialties
 * @param {Array<Object>} categories
 * @returns {Object|null}
 */
export function resolveCourseCategory(course, specialties = [], categories = []) {
  if (!course || !Array.isArray(categories) || categories.length === 0) return null;

  const specialty = resolveCourseSpecialty(course, specialties);
  if (specialty) {
    return categories.find((c) => c.id === specialty.categoryId) || null;
  }

  const legacyKey = normalizeText(course.category);
  const mappedCatId = LEGACY_CATEGORY_MAP[legacyKey] || legacyKey;
  return categories.find((c) => c.id === mappedCatId) || null;
}

/**
 * Determina si una especialidad y su categoría padre están ambas activas.
 * @param {Object|null} specialty
 * @param {Array<Object>} categories
 * @returns {boolean}
 */
export function isSpecialtyEffectivelyActive(specialty, categories = []) {
  if (!specialty || specialty.active !== true) return false;
  const parent = categories.find((c) => c.id === specialty.categoryId);
  return Boolean(parent && parent.active === true);
}

/**
 * Determina si un curso debe ser visible en el catálogo público.
 * @param {Object|null} course
 * @param {Array<Object>} specialties
 * @param {Array<Object>} categories
 * @returns {boolean}
 */
export function isCoursePubliclyVisible(course, specialties = [], categories = []) {
  if (!course) return false;
  if (course.status && course.status !== 'active') return false;

  const specialty = resolveCourseSpecialty(course, specialties);
  if (specialty) {
    return isSpecialtyEffectivelyActive(specialty, categories);
  }

  const category = resolveCourseCategory(course, specialties, categories);
  return Boolean(category && category.active === true);
}

/**
 * Devuelve las claves legacy que apuntan a una categoría dada.
 * @param {string} categoryId
 * @returns {string[]}
 */
export function getLegacyKeysForCategory(categoryId) {
  return Object.entries(LEGACY_CATEGORY_MAP)
    .filter(([, mappedId]) => mappedId === categoryId)
    .map(([legacyKey]) => legacyKey);
}

/**
 * Devuelve las claves legacy no ambiguas que apuntan a una especialidad dada.
 * @param {string} specialtyId
 * @returns {string[]}
 */
export function getLegacyKeysForSpecialty(specialtyId) {
  return Object.entries(LEGACY_UNAMBIGUOUS_SPECIALTY_MAP)
    .filter(([, mappedId]) => mappedId === specialtyId)
    .map(([legacyKey]) => legacyKey);
}
