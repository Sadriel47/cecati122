import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applySavedEntityToList,
  applyToggledStatusToList,
  applyDeletedEntityFromList,
} from '../src/utils/adminMutationState.js';
import { saveCourse, deleteCourse, getCourses, clearCoursesCache } from '../src/services/coursesService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('G.4.6.10: applySavedEntityToList inserta curso creado con ID real de Firestore sin duplicados', () => {
  const initial = [{ id: 'c1', title: 'Curso Existente', status: 'active', createdAt: '2026-01-01' }];
  const savedFromFirestore = {
    id: 'real-firestore-id-99',
    title: 'Nuevo Curso',
    status: 'active',
    createdAt: { _methodName: 'serverTimestamp' },
    updatedAt: { _methodName: 'serverTimestamp' },
    storageCleanupWarning: 'ignorar',
  };

  const afterCreate = applySavedEntityToList(initial, savedFromFirestore, null);
  assert.equal(afterCreate.length, 2);
  assert.equal(afterCreate[0].id, 'real-firestore-id-99');
  assert.equal(typeof afterCreate[0].createdAt, 'string');
  assert.equal(afterCreate[0].storageCleanupWarning, undefined);

  // Reaplicar el mismo ID no duplica
  const afterEdit = applySavedEntityToList(afterCreate, { ...savedFromFirestore, title: 'Nuevo Curso Editado' }, afterCreate[0]);
  assert.equal(afterEdit.length, 2);
  assert.equal(afterEdit[0].title, 'Nuevo Curso Editado');
  assert.equal(afterEdit[0].createdAt, afterCreate[0].createdAt);

  // Eliminar
  const afterDelete = applyDeletedEntityFromList(afterEdit, 'real-firestore-id-99');
  assert.equal(afterDelete.length, 1);
  assert.equal(afterDelete[0].id, 'c1');

  // Toggle
  const afterToggle = applyToggledStatusToList(afterDelete, 'c1', 'inactive');
  assert.equal(afterToggle[0].status, 'inactive');
});

test('G.4.6.10: saveCourse/deleteCourse mantienen invalidación de caché y fallo de escritura no altera caché/estado', async () => {
  clearCoursesCache();
  let getCalls = 0;
  const courseList = [
    { id: 'c1', title: 'Curso Uno', price: '500', image: 'https://example.com/a.jpg', status: 'active' },
  ];

  const readDeps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    whereFn: () => ({}),
    getDocsFn: async () => {
      getCalls += 1;
      return {
        docs: courseList.map((c) => ({ id: c.id, data: () => c })),
        forEach(cb) {
          this.docs.forEach(cb);
        },
      };
    },
  };

  await getCourses('todos', true, readDeps);
  assert.equal(getCalls, 1);

  // Fallo de escritura en saveCourse no invalida ni corrompe
  await assert.rejects(
    saveCourse(
      { id: 'c1', title: 'Curso Uno Edit', category: 'tecnologia', price: '500', image: 'https://example.com/a.jpg' },
      null,
      {
        firestoreDb: {},
        docFn: () => ({}),
        getDocFn: async () => ({ exists: () => false }),
        updateDocFn: async () => {
          throw new Error('Firestore error simulado');
        },
        serverTimestampFn: () => 'ts',
      }
    ),
    /Firestore error simulado/
  );

  // Caché sigue vigente si falló la escritura
  await getCourses('todos', true, readDeps);
  assert.equal(getCalls, 1);

  // Escritura exitosa sí invalida coursesCache (creación pre-generando docRef + setDoc)
  const saved = await saveCourse(
    { title: 'Curso Creado', category: 'tecnologia', price: '800', image: 'https://example.com/b.jpg' },
    null,
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      docFn: () => ({ id: 'new-doc-id' }),
      setDocFn: async () => {},
      serverTimestampFn: () => 'ts',
    }
  );
  assert.equal(saved.id, 'new-doc-id');

  await getCourses('todos', true, readDeps);
  assert.equal(getCalls, 2);

  await deleteCourse('new-doc-id', null, {
    firestoreDb: {},
    docFn: () => ({}),
    getDocFn: async () => ({ exists: () => false }),
    deleteDocFn: async () => {},
  });
  await getCourses('todos', true, readDeps);
  assert.equal(getCalls, 3);

  clearCoursesCache();
});

test('G.4.6.10: invariante estático en useCourses.js — ninguna mutación ejecuta fetchCourses()', () => {
  const hookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useCourses.js'), 'utf8');
  for (const fnName of ['handleSaveCourse', 'handleDeleteCourse', 'handleQuickUpdateCourse', 'handleToggleCourseStatus']) {
    const match = hookSrc.match(new RegExp(`const ${fnName}[\\s\\S]*?\\n  \\};`));
    assert.ok(match, `No se encontró ${fnName}`);
    assert.equal(match[0].includes('fetchCourses'), false, `${fnName} no debe llamar fetchCourses()`);
  }
});
