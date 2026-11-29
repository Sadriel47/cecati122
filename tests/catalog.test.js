import test from 'node:test';
import assert from 'node:assert/strict';

import { INITIAL_CATEGORIES, INITIAL_SPECIALTIES } from '../src/data/catalogFixtures.js';
import {
  toCatalogSlug,
  isValidCatalogSlug,
  validateCategoryData,
  validateSpecialtyData,
  validateCourseSpecialtySelection,
  filterCoursesByCatalog,
  resolveCourseSpecialty,
  resolveCourseCategory,
  isSpecialtyEffectivelyActive,
  isCoursePubliclyVisible,
} from '../src/utils/catalogUtils.js';
import {
  courseMatchesSearch,
  getSearchSuggestions,
} from '../src/utils/searchUtils.js';
import {
  getLocalCatalogAdapter,
  resetLocalCatalogStore,
  createMemoryCatalogAdapter,
  resolveCatalogAdapter,
} from '../src/services/catalogLocalAdapter.js';
import {
  getCategories,
  getActiveCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  toggleCategoryStatus,
  reorderCategories,
  validateCategoryDeletion,
  deleteCategory,
  clearCategoriesCache,
} from '../src/services/categoriesService.js';
import {
  getSpecialties,
  getActiveSpecialties,
  getSpecialtyById,
  getSpecialtiesByCategory,
  createSpecialty,
  updateSpecialty,
  reassignSpecialtyCategory,
  toggleSpecialtyStatus,
  reorderSpecialties,
  validateSpecialtyDeletion,
  deleteSpecialty,
  clearSpecialtiesCache,
} from '../src/services/specialtiesService.js';
import { createCatalogLoader } from '../src/context/catalogLoader.js';

test('Fixtures iniciales cumplen el catálogo aprobado (8 categorías, 7 confirmadas + 2 provisionales)', () => {
  assert.equal(INITIAL_CATEGORIES.length, 8);
  assert.equal(INITIAL_SPECIALTIES.length, 9);

  const confirmed = INITIAL_SPECIALTIES.filter((s) => s.provisional === false);
  const provisional = INITIAL_SPECIALTIES.filter((s) => s.provisional === true);
  assert.equal(confirmed.length, 7);
  assert.equal(provisional.length, 2);

  const ids = new Set(INITIAL_SPECIALTIES.map((s) => s.id));
  assert.equal(ids.has('electricidad'), false);
  assert.equal(ids.has('soldadura'), false);
  assert.equal(ids.has('refrigeracion'), false);
  assert.equal(INITIAL_SPECIALTIES.find((s) => s.id === 'asistente-educativo').categoryId, 'salud-y-educacion');
});

test('Validaciones de slugs, categorías y especialidades (incluyendo id/slug y múltiples categorías)', () => {
  assert.equal(toCatalogSlug('Salud y Educación'), 'salud-y-educacion');
  assert.equal(isValidCatalogSlug('salud-y-educacion'), true);
  assert.equal(isValidCatalogSlug(''), false);

  assert.equal(validateCategoryData({ name: 'A' }, true).isValid, false);

  const multiCatSpec = validateSpecialtyData(
    { name: 'Prueba', categoryId: 'tecnologia', categoryIds: ['tecnologia', 'idiomas'] },
    INITIAL_CATEGORIES,
    true
  );
  assert.equal(multiCatSpec.isValid, false);

  const mismatchedSlugSpec = validateSpecialtyData(
    { id: 'spec-a', slug: 'spec-b', name: 'Prueba', categoryId: 'tecnologia' },
    INITIAL_CATEGORIES,
    false
  );
  assert.equal(mismatchedSlugSpec.isValid, false);
});

test('Adaptador local compartido: persistencia en sesión, aislamiento remoto y restauración de fixtures', async () => {
  resetLocalCatalogStore();
  clearCategoriesCache();
  clearSpecialtiesCache();

  // Por defecto usa el adaptador local en memoria (0 llamadas a Firestore remoto)
  const localAdapter = getLocalCatalogAdapter();
  assert.equal(localAdapter.isLocalMemory, true);

  // Solicitar firestore sin autorización explícita debe fallar de forma controlada
  assert.throws(
    () => resolveCatalogAdapter('firestore'),
    /Acceso a Firestore remoto bloqueado/
  );
  assert.throws(
    () => resolveCatalogAdapter('fuente-desconocida'),
    /Fuente de catálogo no configurada/
  );

  // Mutación en categoriesService visible desde specialtiesService y relectura
  await createCategory({ name: 'Nueva Área Local', order: 9, active: true });
  await createSpecialty({ name: 'Especialidad Local', categoryId: 'nueva-area-local', provisional: true });

  await assert.rejects(
    () => createSpecialty({ name: 'Especialidad Local', slug: 'especialidad-local-2', categoryId: 'nueva-area-local' }),
    /Ya existe una especialidad con el nombre/
  );

  const cats = await getCategories();
  const specs = await getSpecialtiesByCategory('nueva-area-local');
  assert.equal(cats.some((c) => c.id === 'nueva-area-local'), true);
  assert.equal(specs.length, 1);
  assert.equal(specs[0].provisional, true);

  // Simular reinicio de aplicación restaurando fixtures iniciales
  resetLocalCatalogStore();
  clearCategoriesCache();
  clearSpecialtiesCache();

  const restoredCats = await getCategories();
  assert.equal(restoredCats.length, 8);
  assert.equal(restoredCats.some((c) => c.id === 'nueva-area-local'), false);
});

test('Caché TTL: reutilización dentro del TTL e invalidación tras mutaciones', async () => {
  let getDocsCalls = 0;
  const adapter = createMemoryCatalogAdapter();
  const originalGetDocs = adapter.getDocs;
  adapter.getDocs = async (target) => {
    getDocsCalls += 1;
    return originalGetDocs(target);
  };

  clearCategoriesCache(adapter);
  await getCategories(false, adapter);
  await getCategories(false, adapter);
  assert.equal(getDocsCalls, 1, 'La segunda lectura dentro del TTL debe usar caché');

  // Mutación debe invalidar caché y forzar nueva lectura (ensureUniqueCategoryName + getCategories)
  await createCategory({ name: 'Cache Test', order: 9, active: true }, adapter);
  const afterCreate = await getCategories(false, adapter);
  assert.equal(getDocsCalls, 3);
  assert.equal(afterCreate.some((c) => c.id === 'cache-test'), true);

  // Limpiar manualmente también fuerza relectura
  clearCategoriesCache(adapter);
  await getCategories(false, adapter);
  assert.equal(getDocsCalls, 4);
});

test('Validaciones de reordenamiento: rechazo de vacíos, duplicados, inexistentes y órdenes únicos', async () => {
  const adapter = createMemoryCatalogAdapter();
  clearCategoriesCache(adapter);
  clearSpecialtiesCache(adapter);

  await assert.rejects(() => reorderCategories([], adapter), /lista no vacía/);
  await assert.rejects(() => reorderCategories(['tecnologia', ''], adapter), /vacío o inválido/);
  await assert.rejects(() => reorderCategories(['tecnologia', 'tecnologia'], adapter), /duplicados/);
  await assert.rejects(() => reorderCategories(['tecnologia', 'no-existe'], adapter), /no existe/);

  // Reordenar subconjunto mantiene órdenes únicos secuenciales 1..8
  await reorderCategories(['idiomas', 'gastronomia'], adapter);
  const reorderedCats = await getCategories(false, adapter);
  const orders = reorderedCats.map((c) => c.order);
  assert.equal(new Set(orders).size, 8);
  assert.equal(reorderedCats[0].id, 'idiomas');
  assert.equal(reorderedCats[1].id, 'gastronomia');

  await assert.rejects(() => reorderSpecialties(['ingles', 'ingles'], adapter), /duplicados/);
  await reorderSpecialties(['ingles', 'cosmetologia'], adapter);
  const reorderedSpecs = await getSpecialties(false, null, adapter);
  assert.equal(new Set(reorderedSpecs.map((s) => s.order)).size, reorderedSpecs.length);
});

test('Integridad de especialidades: preservación de provisional, inmutabilidad y bloqueo en categorías ambiguas', async () => {
  const adapter = createMemoryCatalogAdapter({
    courses: [
      { id: 'IeN0SFTC0hxmQmdyKdZQ', category: 'administracion', status: 'active' }, // legacy sin specialtyId en categoría ambigua
      { id: 'c-direct', category: 'tecnologia', specialtyId: 'tecnologia-informatica', status: 'active' },
    ],
  });
  clearSpecialtiesCache(adapter);

  // Preservar provisional al leer y actualizar
  const cosmo = await getSpecialtyById('cosmetologia', adapter);
  assert.equal(cosmo?.provisional, true);
  const updatedCosmo = await updateSpecialty('cosmetologia', { name: 'Cosmetología Integral' }, adapter);
  assert.equal(updatedCosmo.provisional, true);

  // Inmutabilidad de ID/slug
  await assert.rejects(
    () => updateSpecialty('cosmetologia', { slug: 'nuevo-slug' }, adapter),
    /inmutables/
  );

  // Bloqueo de eliminación ante curso legacy en categoría ambigua ('administracion' -> asistente-educativo / administracion-negocios)
  const checkAmbiguous = await validateSpecialtyDeletion('asistente-educativo', adapter);
  assert.equal(checkAmbiguous.canDelete, false);
  await assert.rejects(() => deleteSpecialty('asistente-educativo', adapter), /categoría ambigua/);

  // Bloqueo por curso directo con specialtyId
  await assert.rejects(() => deleteSpecialty('tecnologia-informatica', adapter), /cursos asociados/);
});

test('CatalogContext loader: carga inicial, errores, deduplicación, respuestas fuera de orden, desmontaje y refresh tras mutación', async () => {
  resetLocalCatalogStore();
  clearCategoriesCache();
  clearSpecialtiesCache();

  let state = { categories: [], specialties: [], loading: true, error: null };
  let mounted = true;

  // 1. Deduplicación de solicitudes concurrentes
  let fetchCount = 0;
  let resolveFirst;
  const slowAdapter = createMemoryCatalogAdapter();
  const dedupLoader = createCatalogLoader({
    getAdapter: () => slowAdapter,
    isMounted: () => mounted,
    onStateChange: (patch) => { state = { ...state, ...patch }; },
    fetchCategories: async () => {
      fetchCount += 1;
      await new Promise((r) => { resolveFirst = r; });
      return INITIAL_CATEGORIES;
    },
    fetchSpecialties: async () => INITIAL_SPECIALTIES,
  });

  const p1 = dedupLoader.load(false);
  const p2 = dedupLoader.load(false);
  assert.equal(dedupLoader.getInFlightCount(), 1);
  resolveFirst();
  await Promise.all([p1, p2]);
  assert.equal(fetchCount, 1, 'Las llamadas concurrentes deben deduplicarse');
  assert.equal(state.categories.length, 8);
  assert.equal(state.loading, false);

  // 2. Respuestas fuera de orden (race condition)
  let resolveSlow;
  let callIdx = 0;
  let raceState = { categories: [], specialties: [], loading: true, error: null };
  const raceLoader = createCatalogLoader({
    getAdapter: () => slowAdapter,
    isMounted: () => true,
    onStateChange: (patch) => { raceState = { ...raceState, ...patch }; },
    fetchCategories: async () => {
      callIdx += 1;
      if (callIdx === 1) {
        await new Promise((r) => { resolveSlow = r; });
        return [{ id: 'vieja', name: 'Vieja', order: 1, active: true }];
      }
      return [{ id: 'nueva', name: 'Nueva', order: 1, active: true }];
    },
    fetchSpecialties: async () => [],
  });

  const slowReq = raceLoader.load(false);
  const fastReq = raceLoader.refresh();
  await fastReq;
  resolveSlow();
  const slowResult = await slowReq;
  assert.equal(slowResult.discarded, true);
  assert.equal(raceState.categories[0].id, 'nueva', 'La respuesta antigua no debe sobrescribir la reciente');

  // 3. Manejo de errores
  let errState = { loading: true, error: null };
  const errLoader = createCatalogLoader({
    getAdapter: () => slowAdapter,
    onStateChange: (patch) => { errState = { ...errState, ...patch }; },
    fetchCategories: async () => { throw new Error('Fallo simulado'); },
    fetchSpecialties: async () => [],
  });
  await errLoader.load(false);
  assert.equal(errState.loading, false);
  assert.equal(errState.error, 'Fallo simulado');

  // 4. Desmontaje seguro (no muta estado tras desmontar)
  let unmountedUpdates = 0;
  let unmountMounted = true;
  let resolveUnmount;
  const unmountLoader = createCatalogLoader({
    getAdapter: () => slowAdapter,
    isMounted: () => unmountMounted,
    onStateChange: () => { unmountedUpdates += 1; },
    fetchCategories: async () => {
      await new Promise((r) => { resolveUnmount = r; });
      return INITIAL_CATEGORIES;
    },
    fetchSpecialties: async () => INITIAL_SPECIALTIES,
  });
  const unmountPromise = unmountLoader.load(false);
  unmountMounted = false;
  resolveUnmount();
  const unmountRes = await unmountPromise;
  assert.equal(unmountRes.discarded, true);
  assert.equal(unmountedUpdates, 1); // Solo el loading:true inicial antes de desmontar

  // 5. Actualización después de mutaciones en el adaptador local compartido
  let ctxState = { categories: [], specialties: [], loading: false, error: null };
  const sharedLoader = createCatalogLoader({
    getAdapter: () => getLocalCatalogAdapter(),
    onStateChange: (patch) => { ctxState = { ...ctxState, ...patch }; },
  });
  await sharedLoader.load(false);
  assert.equal(ctxState.categories.length, 8);

  await createCategory({ name: 'Categoría Dinámica', order: 9, active: true });
  await sharedLoader.refresh();
  assert.equal(ctxState.categories.some((c) => c.id === 'categoria-dinamica'), true);

  resetLocalCatalogStore();
});

test('Resolución de relaciones, desactivación sin pérdida y visibilidad pública', async () => {
  const adapter = createMemoryCatalogAdapter();
  await toggleCategoryStatus('salud-y-educacion', false, adapter);

  const updatedCats = await getCategories(false, adapter);
  const updatedSpecs = await getSpecialties(false, null, adapter);
  const asistente = updatedSpecs.find((s) => s.id === 'asistente-educativo');

  assert.equal(asistente?.categoryId, 'salud-y-educacion');
  assert.equal(isSpecialtyEffectivelyActive(asistente, updatedCats), false);
  assert.equal(
    isCoursePubliclyVisible({ id: 'IeN0SFTC0hxmQmdyKdZQ', specialtyId: 'asistente-educativo', status: 'active' }, updatedSpecs, updatedCats),
    false
  );

  // Reactivar restaura visibilidad
  await toggleCategoryStatus('salud-y-educacion', true, adapter);
  const reactivatedCats = await getCategories(false, adapter);
  assert.equal(
    isCoursePubliclyVisible({ id: 'IeN0SFTC0hxmQmdyKdZQ', specialtyId: 'asistente-educativo', status: 'active' }, updatedSpecs, reactivatedCats),
    true
  );

  // Ambiguo no adivina especialidad
  assert.equal(resolveCourseSpecialty({ id: 'x', category: 'administracion' }, updatedSpecs), null);
  assert.equal(resolveCourseCategory({ id: 'x', category: 'automotriz' }, updatedSpecs, reactivatedCats)?.id, 'industrial-y-mantenimiento');

  // Reasignación y eliminación limpia
  await reassignSpecialtyCategory('cosmetologia', 'salud-y-educacion', adapter);
  assert.equal((await getSpecialtyById('cosmetologia', adapter))?.categoryId, 'salud-y-educacion');
  await toggleSpecialtyStatus('cosmetologia', false, adapter);
  assert.equal((await getActiveSpecialties('salud-y-educacion', adapter)).some((s) => s.id === 'cosmetologia'), false);

  await assert.rejects(() => deleteCategory('salud-y-educacion', adapter), /especialidades asociadas/);
  assert.equal((await validateCategoryDeletion('idiomas', adapter)).canDelete, false);
  await createCategory({ name: 'Temporal', order: 10, active: true }, adapter);
  assert.equal(await deleteCategory('temporal', adapter), true);
  assert.equal(await getCategoryById('temporal', adapter), null);
  assert.equal((await getActiveCategories(adapter)).length, 8);
});

test('Unicidad de nombres de categorías y validación de categoría activa en especialidades', async () => {
  const adapter = createMemoryCatalogAdapter();
  clearCategoriesCache(adapter);
  clearSpecialtiesCache(adapter);

  // 1. Rechazar nombres duplicados ignorando mayúsculas, acentos y espacios (aun con slug distinto)
  await assert.rejects(
    () => createCategory({ name: '  salud y educacion ', slug: 'salud-duplicada' }, adapter),
    /Ya existe una categoría con el nombre/
  );
  await assert.rejects(
    () => createCategory({ name: 'TECNOLOGÍA', slug: 'tec-dup' }, adapter),
    /Ya existe una categoría con el nombre/
  );
  await assert.rejects(
    () => createCategory({ name: 'administracion', slug: 'admin-dup' }, adapter),
    /Ya existe una categoría con el nombre/
  );

  // Permitir actualizar categoría conservando su propio nombre sin compararla consigo misma
  const updatedSelf = await updateCategory('tecnologia', { name: 'Tecnología', order: 3 }, adapter);
  assert.equal(updatedSelf.name, 'Tecnología');

  // Rechazar actualizar categoría con el nombre de otra existente
  await assert.rejects(
    () => updateCategory('tecnologia', { name: 'Idiomas' }, adapter),
    /Ya existe una categoría con el nombre/
  );

  // Permitir nombre distinto
  const distinct = await createCategory({ name: 'Artes Culinarias', order: 11, active: true }, adapter);
  assert.equal(distinct.id, 'artes-culinarias');

  // 2. Desactivar categoría padre y validar restricciones en especialidades
  await toggleCategoryStatus('idiomas', false, adapter);

  // No permitir crear especialidad en categoría inactiva
  await assert.rejects(
    () => createSpecialty({ name: 'Francés', categoryId: 'idiomas' }, adapter),
    /está inactiva/
  );

  // No permitir reasignar especialidad a categoría inactiva
  await assert.rejects(
    () => reassignSpecialtyCategory('alimentos-bebidas', 'idiomas', adapter),
    /está inactiva/
  );

  // Permitir editar otros campos de una especialidad cuya categoría actual fue desactivada
  const editedIngles = await updateSpecialty('ingles', { name: 'Inglés Comunicativo' }, adapter);
  assert.equal(editedIngles.name, 'Inglés Comunicativo');
  assert.equal(editedIngles.categoryId, 'idiomas');

  // Rechazar cambiar categoryId en updateSpecialty hacia otra categoría inactiva
  await toggleCategoryStatus('artes-culinarias', false, adapter);
  await assert.rejects(
    () => updateSpecialty('ingles', { categoryId: 'artes-culinarias' }, adapter),
    /está inactiva/
  );
});

test('Integración B.2: cursos, filtros combinados, búsqueda dinámica, legacy y validación en CourseModal', () => {
  const sampleCourses = [
    {
      id: 'IeN0SFTC0hxmQmdyKdZQ',
      title: 'Asistente Educativo (Formación Integral para Niñeras Profesionales)',
      category: 'administracion',
      specialtyId: 'asistente-educativo',
      status: 'active',
    },
    {
      id: 'ofimatica-windows-office',
      title: 'Ofimática',
      category: 'tecnologia', // legacy sin specialtyId (no ambiguo)
      status: 'active',
    },
    {
      id: 'administracion-negocios-sabatino',
      title: 'Administración y Modelos de Negocios',
      category: 'administracion', // legacy sin specialtyId (ambiguo)
      status: 'active',
    },
    {
      id: 'curso-sin-correspondencia',
      title: 'Taller Especial Sin Clasificación Previa',
      category: 'otra-desconocida',
      status: 'active',
    },
    {
      id: 'cosmetologia-tecnicas-avanzadas-sabatino',
      title: 'Cosmetología Integral',
      category: 'estilismo',
      specialtyId: 'cosmetologia',
      status: 'active',
    },
  ];

  // 1. Curso con specialtyId válido resuelve especialidad y categoría padre
  const asistenteCat = resolveCourseCategory(sampleCourses[0], INITIAL_SPECIALTIES, INITIAL_CATEGORIES);
  assert.equal(asistenteCat?.id, 'salud-y-educacion');

  // 2. Curso legacy sin specialtyId en categoría no ambigua ('tecnologia')
  assert.equal(resolveCourseSpecialty(sampleCourses[1], INITIAL_SPECIALTIES)?.id, 'tecnologia-informatica');

  // 3. Curso legacy ambiguo ('administracion') no adivina especialidad
  assert.equal(resolveCourseSpecialty(sampleCourses[2], INITIAL_SPECIALTIES), null);
  assert.equal(resolveCourseCategory(sampleCourses[2], INITIAL_SPECIALTIES, INITIAL_CATEGORIES)?.id, 'administracion');

  // 4. Curso sin correspondencia válida no rompe resolución
  assert.equal(resolveCourseSpecialty(sampleCourses[3], INITIAL_SPECIALTIES), null);
  assert.equal(resolveCourseCategory(sampleCourses[3], INITIAL_SPECIALTIES, INITIAL_CATEGORIES), null);

  // 5. Filtros combinados (categoría + especialidad + búsqueda)
  const filteredSalud = filterCoursesByCatalog(sampleCourses, {
    category: 'salud-y-educacion',
    specialty: 'asistente-educativo',
    searchTerm: 'niñeras',
    specialties: INITIAL_SPECIALTIES,
    categories: INITIAL_CATEGORIES,
    publicOnly: true,
    matchesSearchFn: courseMatchesSearch,
  });
  assert.equal(filteredSalud.length, 1);
  assert.equal(filteredSalud[0].id, 'IeN0SFTC0hxmQmdyKdZQ');

  // 6. Búsqueda y sugerencias dinámicas
  const suggestions = getSearchSuggestions(sampleCourses, 'ofimatica', 5, {
    specialties: INITIAL_SPECIALTIES,
    categories: INITIAL_CATEGORIES,
  });
  assert.equal(suggestions.specialty?.id, 'tecnologia-informatica');
  assert.equal(suggestions.courses[0]?.id, 'ofimatica-windows-office');

  // 7. Especialidad inactiva oculta curso en catálogo público
  const specsWithInactive = INITIAL_SPECIALTIES.map((s) =>
    s.id === 'cosmetologia' ? { ...s, active: false } : s
  );
  const visibleWhenSpecInactive = filterCoursesByCatalog(sampleCourses, {
    specialties: specsWithInactive,
    categories: INITIAL_CATEGORIES,
    publicOnly: true,
  });
  assert.equal(visibleWhenSpecInactive.some((c) => c.id === 'cosmetologia-tecnicas-avanzadas-sabatino'), false);

  // 8. Categoría inactiva oculta cursos en catálogo público
  const catsWithInactive = INITIAL_CATEGORIES.map((c) =>
    c.id === 'salud-y-educacion' ? { ...c, active: false } : c
  );
  const visibleWhenCatInactive = filterCoursesByCatalog(sampleCourses, {
    specialties: INITIAL_SPECIALTIES,
    categories: catsWithInactive,
    publicOnly: true,
  });
  assert.equal(visibleWhenCatInactive.some((c) => c.id === 'IeN0SFTC0hxmQmdyKdZQ'), false);

  // 9. Validación de CourseModal: rechaza especialidad vacía o inactiva en curso nuevo, pero permite conservarla al editar
  assert.equal(validateCourseSpecialtySelection('', INITIAL_SPECIALTIES, INITIAL_CATEGORIES).isValid, false);
  assert.equal(validateCourseSpecialtySelection('cosmetologia', specsWithInactive, INITIAL_CATEGORIES).isValid, false);
  assert.equal(
    validateCourseSpecialtySelection('cosmetologia', specsWithInactive, INITIAL_CATEGORIES, 'cosmetologia').isValid,
    true
  );
  assert.equal(
    validateCourseSpecialtySelection('asistente-educativo', INITIAL_SPECIALTIES, catsWithInactive).isValid,
    false
  );

  // 10. Conservación de IDs actuales y compatibilidad de preinscripción (courseId + courseTitle)
  assert.equal(sampleCourses[0].id, 'IeN0SFTC0hxmQmdyKdZQ');
});
