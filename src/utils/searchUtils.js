/**
 * Utilidades de búsqueda y normalización de texto para CECATI 122.
 * Las listas de categorías y especialidades provienen dinámicamente de CatalogContext.
 */

/**
 * Normaliza una cadena de texto eliminando acentos, diacríticos y convirtiendo a minúsculas.
 * @param {string} str
 * @returns {string}
 */
export function normalizeText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Evalúa si un término coincide con una especialidad dinámica del catálogo.
 * @param {Object} spec
 * @param {string} termNorm
 * @returns {boolean}
 */
function isSpecialtyMatch(spec, termNorm) {
  if (!spec || !termNorm || termNorm.length < 2) return false;

  const sIdNorm = normalizeText(spec.id);
  const sNameNorm = normalizeText(spec.name);
  const sShortNorm = normalizeText(spec.shortLabel);

  if (
    sIdNorm.startsWith(termNorm) ||
    sNameNorm.startsWith(termNorm) ||
    sShortNorm.startsWith(termNorm)
  ) {
    return true;
  }

  if (
    termNorm.length >= 3 &&
    (sIdNorm.includes(termNorm) || sNameNorm.includes(termNorm) || sShortNorm.includes(termNorm))
  ) {
    return true;
  }

  const keywords = Array.isArray(spec.keywords) ? spec.keywords : [];
  return keywords.some((k) => {
    const kNorm = normalizeText(k);
    if (kNorm.startsWith(termNorm)) return true;
    if (termNorm.length >= 4 && kNorm.includes(termNorm)) return true;
    return false;
  });
}

/**
 * Evalúa si un curso coincide con un término de búsqueda usando el catálogo dinámico.
 * @param {Object} course
 * @param {string} searchTerm
 * @param {{ specialties?: Array, categories?: Array }} [catalog]
 * @returns {boolean}
 */
export function courseMatchesSearch(course, searchTerm, catalog = {}) {
  if (!searchTerm || !searchTerm.trim()) return true;
  if (!course) return false;

  const termNorm = normalizeText(searchTerm);
  if (!termNorm) return true;

  // 1. Título del curso
  if (normalizeText(course.title).includes(termNorm)) return true;

  // 2. Especialidad y categoría dinámicas
  const specialties = Array.isArray(catalog?.specialties) ? catalog.specialties : [];
  const categories = Array.isArray(catalog?.categories) ? catalog.categories : [];

  if (course.specialtyId && specialties.length > 0) {
    const spec = specialties.find((s) => s.id === course.specialtyId);
    if (spec) {
      if (isSpecialtyMatch(spec, termNorm)) return true;
      const cat = categories.find((c) => c.id === spec.categoryId);
      if (cat && normalizeText(cat.name).includes(termNorm)) return true;
    }
  } else if (specialties.length > 0) {
    // Compatibilidad legacy por clave si no hay specialtyId aún
    const catNorm = normalizeText(course.category);
    const matchedSpecs = specialties.filter((s) => isSpecialtyMatch(s, termNorm));
    if (matchedSpecs.some((s) => normalizeText(s.id) === catNorm)) {
      return true;
    }
  }

  // 3. Categoría legacy directa
  if (course.category && normalizeText(course.category).includes(termNorm)) return true;

  // 4. Perfil de egreso
  if (course.profile && normalizeText(course.profile).includes(termNorm)) return true;

  // 5. Temario
  if (Array.isArray(course.syllabus) && course.syllabus.some((mod) => normalizeText(mod).includes(termNorm))) {
    return true;
  }

  // 6. Instructor
  if (course.instructor && normalizeText(course.instructor).includes(termNorm)) return true;

  // 7. Horario o Turno
  if (course.schedule && normalizeText(course.schedule).includes(termNorm)) return true;
  if (course.shift && normalizeText(course.shift).includes(termNorm)) return true;

  return false;
}

/**
 * Obtiene sugerencias de búsqueda usando especialidades activas del catálogo dinámico.
 * @param {Array<Object>} courses
 * @param {string} query
 * @param {number} [maxCourses=5]
 * @param {{ specialties?: Array, categories?: Array }} [catalog]
 * @returns {{ specialty: Object|null, courses: Array<Object> }}
 */
export function getSearchSuggestions(courses = [], query = '', maxCourses = 5, catalog = {}) {
  if (!query || !query.trim()) {
    return { specialty: null, courses: [] };
  }

  const termNorm = normalizeText(query);
  if (!termNorm || termNorm.length < 2) {
    return { specialty: null, courses: [] };
  }

  const specialties = Array.isArray(catalog?.specialties) ? catalog.specialties : [];
  const categories = Array.isArray(catalog?.categories) ? catalog.categories : [];

  const activeSpecs = specialties.filter((s) => {
    if (!s.active) return false;
    const parent = categories.find((c) => c.id === s.categoryId);
    return !categories.length || Boolean(parent && parent.active);
  });

  const matchedSpec = activeSpecs.find((s) => isSpecialtyMatch(s, termNorm)) || null;
  let specialtyInfo = null;

  if (matchedSpec) {
    const count = courses.filter((c) => {
      if (c.specialtyId) return c.specialtyId === matchedSpec.id;
      return normalizeText(c.category) === normalizeText(matchedSpec.id);
    }).length;

    specialtyInfo = {
      ...matchedSpec,
      label: matchedSpec.name,
      courseCount: count,
    };
  }

  const matchingCourses = courses
    .filter((c) => courseMatchesSearch(c, query, { specialties, categories }))
    .slice(0, maxCourses);

  return {
    specialty: specialtyInfo,
    courses: matchingCourses,
  };
}
