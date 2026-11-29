import test from 'node:test';
import assert from 'node:assert/strict';
import { getCoursesPage, getCourses } from '../src/services/coursesService.js';
import { courseMatchesSearch } from '../src/utils/searchUtils.js';
import {
  filterCoursesByCatalog,
  resolveCourseSpecialty,
  resolveCourseCategory,
  isCoursePubliclyVisible,
} from '../src/utils/catalogUtils.js';
import { INITIAL_CATEGORIES, INITIAL_SPECIALTIES } from '../src/data/catalogFixtures.js';

function makeFakeDocs(items) {
  return items.map((item) => ({
    id: item.id,
    data: () => ({ ...item }),
  }));
}

test('G.4.3.2 — getCoursesPage pagina >24 cursos sin duplicados y distingue catálogo vacío vs error', async () => {
  const allActive = Array.from({ length: 28 }, (_, i) => ({
    id: `c-${String(i + 1).padStart(2, '0')}`,
    title: `Curso ${i + 1}`,
    status: 'active',
    category: 'tecnologia',
    specialtyId: 'tecnologia-informatica',
  }));

  // Página 1 (24 items + 1 lookahead -> hasMore = true)
  const p1 = await getCoursesPage(
    { publicOnly: true, pageSize: 24 },
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      queryFn: (_ref, ...c) => c,
      whereFn: () => ({}),
      orderByFn: () => ({}),
      startAfterFn: () => ({}),
      limitFn: () => ({}),
      documentIdFn: () => '__name__',
      getDocsFn: async () => ({ docs: makeFakeDocs(allActive.slice(0, 25)) }),
    }
  );
  assert.equal(p1.courses.length, 24);
  assert.equal(p1.hasMore, true);
  assert.equal(p1.nextCursor.id, 'c-24');

  // Página 2 (4 restantes -> hasMore = false)
  const p2 = await getCoursesPage(
    { publicOnly: true, pageSize: 24, cursor: p1.nextCursor },
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      queryFn: (_ref, ...c) => c,
      whereFn: () => ({}),
      orderByFn: () => ({}),
      startAfterFn: () => ({}),
      limitFn: () => ({}),
      documentIdFn: () => '__name__',
      getDocsFn: async () => ({ docs: makeFakeDocs(allActive.slice(24)) }),
    }
  );
  assert.equal(p2.courses.length, 4);
  assert.equal(p2.hasMore, false);
  assert.equal(p2.nextCursor, null);

  const combinedIds = [...p1.courses, ...p2.courses].map((c) => c.id);
  assert.equal(new Set(combinedIds).size, 28);

  // Catálogo realmente vacío
  const empty = await getCoursesPage(
    { publicOnly: true, pageSize: 24 },
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      queryFn: () => ({}),
      whereFn: () => ({}),
      orderByFn: () => ({}),
      startAfterFn: () => ({}),
      limitFn: () => ({}),
      documentIdFn: () => '__name__',
      getDocsFn: async () => ({ docs: [] }),
    }
  );
  assert.deepEqual(empty, { courses: [], nextCursor: null, hasMore: false });

  // Error de Firestore propagado (no devuelve [])
  await assert.rejects(
    () =>
      getCoursesPage(
        { publicOnly: true, pageSize: 24 },
        {
          firestoreDb: {},
          collectionFn: () => ({}),
          queryFn: () => ({}),
          whereFn: () => ({}),
          orderByFn: () => ({}),
          startAfterFn: () => ({}),
          limitFn: () => ({}),
          documentIdFn: () => '__name__',
          getDocsFn: async () => {
            throw new Error('permission-denied');
          },
        }
      ),
    /permission-denied/
  );

  await assert.rejects(
    () =>
      getCourses('todos', true, {
        firestoreDb: {},
        collectionFn: () => ({}),
        queryFn: () => ({}),
        whereFn: () => ({}),
        getDocsFn: async () => {
          throw new Error('network-unavailable');
        },
      }),
    /network-unavailable/
  );
});

test('G.4.3.2 — Búsqueda administrativa, resolución dinámica, sin especialidad, inexistente/inactiva y exclusión pública', () => {
  const categories = INITIAL_CATEGORIES.map((c) => ({ ...c }));
  const specialties = [
    ...INITIAL_SPECIALTIES.map((s) => ({ ...s })),
    {
      id: 'spec-inactiva',
      name: 'Especialidad Pausada',
      shortLabel: 'Pausada',
      categoryId: 'tecnologia',
      active: false,
      order: 99,
      keywords: [],
    },
  ];

  const courses = [
    {
      id: 'act-1',
      title: 'Excel Financiero',
      status: 'active',
      category: 'tecnologia',
      specialtyId: 'tecnologia-informatica',
    },
    {
      id: 'inact-1',
      title: 'Curso Oculto Inactivo',
      status: 'inactive',
      category: 'tecnologia',
      specialtyId: 'tecnologia-informatica',
    },
    {
      id: 'draft-1',
      title: 'Curso Borrador',
      status: 'draft',
      category: 'tecnologia',
      specialtyId: 'tecnologia-informatica',
    },
    {
      id: 'legacy-unassigned',
      title: 'Curso Legacy Sin Especialidad',
      status: 'active',
      category: 'administracion',
    },
    {
      id: 'missing-spec',
      title: 'Curso Referencia Rota',
      status: 'active',
      category: 'tecnologia',
      specialtyId: 'especialidad-inexistente',
    },
    {
      id: 'inactive-spec',
      title: 'Curso Especialidad Inactiva',
      status: 'active',
      category: 'tecnologia',
      specialtyId: 'spec-inactiva',
    },
  ];

  // Búsqueda administrativa por categoría y especialidad dinámicas
  assert.equal(
    courseMatchesSearch(courses[0], 'Tecnología e Informática', { categories, specialties }),
    true
  );
  assert.equal(
    courseMatchesSearch(courses[0], 'Tecnología', { categories, specialties }),
    true
  );

  // Resolución de nombres dinámicos
  assert.equal(resolveCourseSpecialty(courses[0], specialties)?.name, 'Tecnología e Informática');
  assert.equal(resolveCourseCategory(courses[0], specialties, categories)?.name, 'Tecnología');

  // Curso sin especialidad asignada (legacy) sigue resolviendo categoría y no rompe
  assert.equal(resolveCourseSpecialty(courses[3], specialties), null);
  assert.equal(resolveCourseCategory(courses[3], specialties, categories)?.id, 'administracion');

  // Especialidad inexistente o inactiva
  assert.equal(resolveCourseSpecialty(courses[4], specialties), null);
  assert.equal(isCoursePubliclyVisible(courses[4], specialties, categories), true); // cae a categoría activa sin romper
  assert.equal(isCoursePubliclyVisible(courses[5], specialties, categories), false); // especialidad inactiva oculta en público

  // Filtro público excluye inactive, draft y especialidad inactiva
  const publicFiltered = filterCoursesByCatalog(courses, {
    category: 'todos',
    specialty: 'todas',
    searchTerm: '',
    specialties,
    categories,
    publicOnly: true,
    matchesSearchFn: courseMatchesSearch,
  });
  const publicIds = publicFiltered.map((c) => c.id);
  assert.deepEqual(publicIds, ['act-1', 'legacy-unassigned', 'missing-spec']);
});
