import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCourseImageFile, COURSE_IMAGE_MAX_BYTES } from '../src/utils/imageUtils.js';
import { sanitizePlainText, validateCourseSchema } from '../src/utils/securityUtils.js';
import { saveCourse, updateCourseStatus, deleteCourse } from '../src/services/coursesService.js';

test('G.4.3.1 — validateCourseImageFile valida MIME y tamaño máximo (5 MB)', () => {
  assert.equal(validateCourseImageFile(null).isValid, false);
  assert.equal(validateCourseImageFile({ type: 'image/gif', size: 1024 }).isValid, false);
  assert.equal(validateCourseImageFile({ type: 'application/pdf', size: 1024 }).isValid, false);
  assert.equal(validateCourseImageFile({ type: 'image/jpeg', size: 0 }).isValid, false);
  assert.equal(validateCourseImageFile({ type: 'image/png', size: COURSE_IMAGE_MAX_BYTES + 1 }).isValid, false);

  assert.equal(validateCourseImageFile({ type: 'image/jpeg', size: 1024 }).isValid, true);
  assert.equal(validateCourseImageFile({ type: 'image/png', size: 2048 }).isValid, true);
  assert.equal(validateCourseImageFile({ type: 'image/webp', size: COURSE_IMAGE_MAX_BYTES }).isValid, true);
});

test('G.4.3.1 — sanitizePlainText conserva caracteres legibles y elimina scripts/tags', () => {
  assert.equal(sanitizePlainText('Diseño & Corte / "Pro"'), 'Diseño & Corte / "Pro"');
  assert.equal(sanitizePlainText('<script>alert(1)</script>Curso <b>Base</b>'), 'Curso Base');
  assert.equal(sanitizePlainText('javascript:alert(1) Texto'), 'alert(1) Texto');
});

test('G.4.3.1 — validateCourseSchema aplica reglas unificadas (título, precio, fechas, imagen, estado)', () => {
  const validCourse = {
    title: 'Electricidad Residencial',
    category: 'electricidad',
    price: '$1,200 MXN',
    shift: 'Matutino',
    startDate: '2026-09-01',
    endDate: '2026-10-15',
    image: 'https://example.com/curso.jpg',
    status: 'active',
  };
  assert.equal(validateCourseSchema(validCourse, { requireImage: true }).isValid, true);

  assert.equal(validateCourseSchema({ ...validCourse, title: 'AB' }, { requireImage: true }).isValid, false);
  assert.equal(validateCourseSchema({ ...validCourse, price: 'gratis' }, { requireImage: true }).isValid, false);
  assert.equal(validateCourseSchema({ ...validCourse, price: '-500' }, { requireImage: true }).isValid, false);
  assert.equal(
    validateCourseSchema({ ...validCourse, startDate: '2026-10-15', endDate: '2026-09-01' }, { requireImage: true }).isValid,
    false
  );
  assert.equal(validateCourseSchema({ ...validCourse, image: 'nota-url' }, { requireImage: true }).isValid, false);
  assert.equal(validateCourseSchema({ ...validCourse, status: 'archived' }, { requireImage: true }).isValid, false);
});

test('G.4.3.1 — saveCourse: si Firestore falla tras subir nueva imagen, la imagen previa permanece intacta y se limpia la nueva', async () => {
  const deletedTargets = [];
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'nuevo.jpg' };

  await assert.rejects(
    () =>
      saveCourse(
        {
          id: 'c-1',
          title: 'Curso de Prueba',
          category: 'tecnologia',
          price: '$800 MXN',
          image: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fv1.jpg?alt=media',
          previousImage: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fv1.jpg?alt=media',
          status: 'active',
        },
        fakeFile,
        {
          firestoreDb: {},
          docFn: () => ({ id: 'c-1' }),
          updateDocFn: async () => {
            throw new Error('Firestore write failed');
          },
          serverTimestampFn: () => 'ts',
          uploadImageFn: async () => ({
            url: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fv2.jpg?alt=media',
            path: 'courses/v2.jpg',
          }),
          deleteImageFn: async (target) => {
            deletedTargets.push(target);
            return { deleted: true };
          },
        }
      ),
    /Firestore write failed/
  );

  // Solo debe intentar limpiar la imagen recién subida (courses/v2.jpg), jamás la previa (v1.jpg)
  assert.deepEqual(deletedTargets, ['courses/v2.jpg']);
});

test('G.4.3.1 — saveCourse: si falla la limpieza de imagen previa tras guardar, el curso queda actualizado con warning', async () => {
  const fakeFile = { type: 'image/png', size: 2048, name: 'nuevo.png' };
  const result = await saveCourse(
    {
      id: 'c-2',
      title: 'Curso Actualizado',
      category: 'tecnologia',
      price: '$900 MXN',
      image: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fold.png?alt=media',
      previousImage: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fold.png?alt=media',
      status: 'active',
    },
    fakeFile,
    {
      firestoreDb: {},
      docFn: () => ({ id: 'c-2' }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      uploadImageFn: async () => ({
        url: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fnew.png?alt=media',
        path: 'courses/new.png',
      }),
      deleteImageFn: async () => ({
        deleted: false,
        warning: 'No se pudo limpiar la imagen anterior en Storage: permiso denegado',
      }),
    }
  );

  assert.equal(result.id, 'c-2');
  assert.equal(result.image, 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fnew.png?alt=media');
  assert.match(result.storageCleanupWarning, /No se pudo limpiar la imagen anterior/);
});

test('G.4.3.1 — updateCourseStatus solo permite active e inactive y rechaza estados inválidos', async () => {
  await assert.rejects(() => updateCourseStatus('c-1', 'draft', { firestoreDb: {} }), /Estado inválido/);
  await assert.rejects(() => updateCourseStatus('c-1', 'deleted', { firestoreDb: {} }), /Estado inválido/);

  let updatedPayload = null;
  const res = await updateCourseStatus('c-1', 'inactive', {
    firestoreDb: {},
    docFn: () => ({ id: 'c-1' }),
    updateDocFn: async (_ref, payload) => {
      updatedPayload = payload;
    },
    serverTimestampFn: () => 'ts',
  });
  assert.deepEqual(res, { id: 'c-1', status: 'inactive' });
  assert.equal(updatedPayload.status, 'inactive');
});

test('G.4.3.1 — deleteCourse confirma eliminación de Firestore antes de limpiar Storage y no falla si Storage falla', async () => {
  const order = [];
  const res = await deleteCourse('c-3', null, {
    firestoreDb: {},
    docFn: () => ({ id: 'c-3' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ image: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc3.jpg?alt=media' }),
    }),
    deleteDocFn: async () => {
      order.push('firestore');
    },
    deleteImageFn: async () => {
      order.push('storage');
      return { deleted: false, warning: 'No se pudo limpiar la imagen anterior en Storage: error' };
    },
  });

  assert.deepEqual(order, ['firestore', 'storage']);
  assert.equal(res.ok, true);
  assert.match(res.storageCleanupWarning, /Storage/);
});
