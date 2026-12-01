import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCourseImageFile, COURSE_IMAGE_MAX_BYTES } from '../src/utils/imageUtils.js';
import { sanitizePlainText, validateCourseSchema } from '../src/utils/securityUtils.js';
import { saveCourse, uploadCourseImage, updateCourseStatus, deleteCourse } from '../src/services/coursesService.js';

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

test('G.4.3.1 — saveCourse: ante rechazo inequívoco de Firestore tras subir nueva imagen, la previa permanece intacta y se limpia solo la nueva', async () => {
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
            throw Object.assign(new Error('Firestore write failed'), { code: 'permission-denied' });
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

test('G.4.3.1 — saveCourse: tras actualización exitosa NO elimina la imagen anterior', async () => {
  const deletedTargets = [];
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
      uploadImageFn: async (_file, opts) => ({
        url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
        path: opts.targetPath,
      }),
      deleteImageFn: async (target) => {
        deletedTargets.push(target);
        return { deleted: true };
      },
    }
  );

  assert.equal(result.id, 'c-2');
  assert.match(result.image, /courses%2Fc-2_cover_a_/);
  assert.deepEqual(deletedTargets, []);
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

test('7.2.3.4 — saveCourse (creación): pre-genera docRef, sube a slot A versionado y guarda con setDoc', async () => {
  const order = [];
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'portada.jpg' };
  const preGeneratedRef = { id: 'course-pre-001' };

  const saved = await saveCourse(
    {
      title: 'Soldadura Industrial',
      category: 'soldadura',
      price: '$1,500 MXN',
      image: '',
      status: 'active',
    },
    fakeFile,
    {
      firestoreDb: {},
      collectionFn: () => ({ path: 'courses' }),
      docFn: () => preGeneratedRef,
      setDocFn: async (refArg, payload) => {
        order.push('setDoc');
        assert.equal(refArg, preGeneratedRef);
        assert.match(payload.image, /courses%2Fcourse-pre-001_cover_a_ver-create-1/);
      },
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'ver-create-1',
      storageInstance: {},
      compressFn: async (f) => f,
      refFn: (_s, p) => ({ fullPath: p }),
      uploadBytesFn: async (r) => {
        order.push(`upload:${r.fullPath}`);
        return { ref: r };
      },
      getDownloadURLFn: async (r) =>
        `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(r.fullPath)}?alt=media&token=t1`,
    }
  );

  assert.equal(saved.id, 'course-pre-001');
  assert.deepEqual(order, ['upload:courses/course-pre-001_cover_a_ver-create-1', 'setDoc']);
});

test('7.2.3.4 — saveCourse (edición): alterna slots A -> B -> A, soporta concurrencia y rutas históricas sin borrar previa', async () => {
  const fakeFile = { type: 'image/webp', size: 2048, name: 'cover.webp' };
  const deletedTargets = [];
  const uploadedPaths = [];

  const makeDeps = (versionId) => ({
    firestoreDb: {},
    docFn: (_db, _col, id) => ({ id }),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
    generateVersionId: versionId ? () => versionId : undefined,
    storageInstance: {},
    compressFn: async (f) => f,
    refFn: (_s, p) => ({ fullPath: p }),
    uploadBytesFn: async (r) => {
      uploadedPaths.push(r.fullPath);
      return { ref: r };
    },
    getDownloadURLFn: async (r) =>
      `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(r.fullPath)}?alt=media&token=${versionId || 'rand'}`,
    deleteImageFn: async (target) => {
      deletedTargets.push(target);
      return { deleted: true };
    },
  });

  // 1) Histórica -> slot A
  const resA = await saveCourse(
    {
      id: 'c-ab',
      title: 'Curso AB',
      category: 'tecnologia',
      price: '$500 MXN',
      image: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2F1710000000_old.jpg?alt=media',
      previousImage: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2F1710000000_old.jpg?alt=media',
    },
    fakeFile,
    makeDeps('v1')
  );
  assert.equal(uploadedPaths[0], 'courses/c-ab_cover_a_v1');

  // 2) Slot A -> slot B
  const resB = await saveCourse(
    {
      id: 'c-ab',
      title: 'Curso AB',
      category: 'tecnologia',
      price: '$500 MXN',
      image: resA.image,
      previousImage: resA.image,
    },
    fakeFile,
    makeDeps('v2')
  );
  assert.equal(uploadedPaths[1], 'courses/c-ab_cover_b_v2');

  // 3) Slot B -> slot A
  await saveCourse(
    {
      id: 'c-ab',
      title: 'Curso AB',
      category: 'tecnologia',
      price: '$500 MXN',
      image: resB.image,
      previousImage: resB.image,
    },
    fakeFile,
    makeDeps('v3')
  );
  assert.equal(uploadedPaths[2], 'courses/c-ab_cover_a_v3');
  assert.deepEqual(deletedTargets, []);

  // 4) Dos cargas concurrentes sobre el mismo slot lógico -> rutas físicas distintas
  const [c1, c2] = await Promise.all([
    saveCourse(
      { id: 'c-ab', title: 'Curso AB', category: 'tecnologia', price: '$500 MXN', image: resA.image, previousImage: resA.image },
      fakeFile,
      makeDeps()
    ),
    saveCourse(
      { id: 'c-ab', title: 'Curso AB', category: 'tecnologia', price: '$500 MXN', image: resA.image, previousImage: resA.image },
      fakeFile,
      makeDeps()
    ),
  ]);
  assert.match(c1.image, /courses%2Fc-ab_cover_b_/);
  assert.match(c2.image, /courses%2Fc-ab_cover_b_/);
  assert.notEqual(c1.image, c2.image);
});

test('7.2.3.4 — saveCourse: rollback limpio si falla upload o setDoc en creación', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'x.jpg' };
  let setDocCalled = false;

  // Fallo de subida -> no escribe Firestore
  await assert.rejects(
    () =>
      saveCourse(
        { title: 'Curso Fallido', category: 'tecnologia', price: '$500 MXN', image: '' },
        fakeFile,
        {
          firestoreDb: {},
          collectionFn: () => ({}),
          docFn: () => ({ id: 'c-fail-up' }),
          setDocFn: async () => {
            setDocCalled = true;
          },
          uploadImageFn: async () => {
            throw new Error('Upload failed');
          },
        }
      ),
    /Upload failed/
  );
  assert.equal(setDocCalled, false);

  // Fallo inequívoco de setDoc en creación (permission-denied) -> limpia solo la nueva carga
  const deletedTargets = [];
  await assert.rejects(
    () =>
      saveCourse(
        { title: 'Curso Fallido FS', category: 'tecnologia', price: '$500 MXN', image: '' },
        fakeFile,
        {
          firestoreDb: {},
          collectionFn: () => ({}),
          docFn: () => ({ id: 'c-fail-fs' }),
          setDocFn: async () => {
            throw Object.assign(new Error('setDoc failed'), { code: 'permission-denied' });
          },
          serverTimestampFn: () => 'ts',
          generateVersionId: () => 'v-fail',
          uploadImageFn: async (_f, opts) => ({
            url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
            path: opts.targetPath,
          }),
          deleteImageFn: async (target) => {
            deletedTargets.push(target);
            return { deleted: true };
          },
        }
      ),
    /setDoc failed/
  );
  assert.deepEqual(deletedTargets, ['courses/c-fail-fs_cover_a_v-fail']);
});

test('7.2.3.4 — uploadCourseImage conserva timeout de 15 segundos y deleteCourse no afecta imágenes ajenas', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'slow.jpg' };

  let markUploadStarted;
  const uploadStarted = new Promise((resolve) => {
    markUploadStarted = resolve;
  });

  const uploadPromise = uploadCourseImage(
    fakeFile,
    {
      storageInstance: {},
      compressFn: async (f) => f,
      refFn: (_s, p) => ({ fullPath: p }),
      uploadBytesFn: () => {
        markUploadStarted();
        return new Promise(() => {});
      },
      getDownloadURLFn: async () => 'https://example.com/never',
    },
    { targetPath: 'courses/c-timeout_cover_a_v1' }
  );

  // Esperar a que compressFn resuelva, uploadBytesFn inicie y setTimeout(..., 15000) quede registrado
  await uploadStarted;
  t.mock.timers.tick(15000);
  await assert.rejects(uploadPromise, /Timeout de subida de imagen/);
  t.mock.timers.reset();

  // deleteCourse con URL externa o asset estático no invoca deleteObjectFn
  let deleteObjectCalls = 0;
  await deleteCourse('c-ext', null, {
    firestoreDb: {},
    docFn: () => ({ id: 'c-ext' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ image: 'https://images.unsplash.com/photo-123' }),
    }),
    deleteDocFn: async () => {},
    storageInstance: {},
    refFn: () => ({}),
    deleteObjectFn: async () => {
      deleteObjectCalls += 1;
    },
  });
  assert.equal(deleteObjectCalls, 0);
});

test('7.2.3.4.1 — saveCourse: previousImage undefined o vacío consulta Firestore; fallo de getDoc detiene antes de subir', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'nuevo.jpg' };
  const slotAUrl = 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc-read_cover_a_v1?alt=media';

  // 1) previousImage === undefined -> lee Firestore y selecciona slot B
  let uploaded1 = null;
  await saveCourse(
    { id: 'c-read', title: 'Curso Lectura', category: 'tecnologia', price: '$500 MXN', image: '' },
    fakeFile,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => ({ exists: () => true, data: () => ({ image: slotAUrl }) }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v2',
      uploadImageFn: async (_f, opts) => {
        uploaded1 = opts.targetPath;
        return { url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`, path: opts.targetPath };
      },
    }
  );
  assert.equal(uploaded1, 'courses/c-read_cover_b_v2');

  // 2) previousImage === '' -> también consulta Firestore y selecciona slot B
  let uploaded2 = null;
  let getDocCalls = 0;
  await saveCourse(
    { id: 'c-read', title: 'Curso Vacío', category: 'tecnologia', price: '$500 MXN', image: '', previousImage: '' },
    fakeFile,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => {
        getDocCalls += 1;
        return { exists: () => true, data: () => ({ image: slotAUrl }) };
      },
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v3',
      uploadImageFn: async (_f, opts) => {
        uploaded2 = opts.targetPath;
        return { url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`, path: opts.targetPath };
      },
    }
  );
  assert.equal(getDocCalls, 1);
  assert.equal(uploaded2, 'courses/c-read_cover_b_v3');

  // 3) Fallo de getDocFn -> propaga error controlado, NO sube imagen y NO modifica Firestore
  let uploadCalledOnReadErr = false;
  let updateCalledOnReadErr = false;
  await assert.rejects(
    () =>
      saveCourse(
        { id: 'c-read', title: 'Curso Error Lectura', category: 'tecnologia', price: '$500 MXN', image: '' },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          getDocFn: async () => {
            throw new Error('Network offline');
          },
          updateDocFn: async () => {
            updateCalledOnReadErr = true;
          },
          uploadImageFn: async () => {
            uploadCalledOnReadErr = true;
            return { url: '', path: '' };
          },
        }
      ),
    /No se pudo verificar la imagen actual del curso/
  );
  assert.equal(uploadCalledOnReadErr, false);
  assert.equal(updateCalledOnReadErr, false);
});

test('7.2.3.4.1 — saveCourse: error ambiguo tras escritura Firestore NO elimina la nueva imagen ni la anterior', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'ambiguous.jpg' };
  const deletedTargets = [];
  const prevUrl = 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc-amb_cover_a_v1?alt=media';
  let persistedInServer = false;

  await assert.rejects(
    () =>
      saveCourse(
        { id: 'c-amb', title: 'Curso Ambiguo', category: 'tecnologia', price: '$500 MXN', image: prevUrl, previousImage: prevUrl },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          updateDocFn: async () => {
            // Simula escritura confirmada en servidor seguida de caída de conexión antes del ACK
            persistedInServer = true;
            throw Object.assign(new Error('Connection lost after commit'), { code: 'unavailable' });
          },
          serverTimestampFn: () => 'ts',
          generateVersionId: () => 'v-amb',
          uploadImageFn: async (_f, opts) => ({
            url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
            path: opts.targetPath,
          }),
          deleteImageFn: async (target) => {
            deletedTargets.push(target);
            return { deleted: true };
          },
        }
      ),
    /Connection lost after commit/
  );

  assert.equal(persistedInServer, true);
  assert.deepEqual(deletedTargets, []);
});

test('7.2.3.4.3 — saveCourse: edición solo texto no consulta getDocFn; previousImage null sí consulta y selecciona slot', async () => {
  let getDocCallsTextOnly = 0;
  await saveCourse(
    {
      id: 'c-text',
      title: 'Curso Solo Texto',
      category: 'tecnologia',
      price: '$600 MXN',
      image: 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc-text_cover_a_v1?alt=media',
    },
    null,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => {
        getDocCallsTextOnly += 1;
        return { exists: () => true, data: () => ({ image: '' }) };
      },
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
    }
  );
  assert.equal(getDocCallsTextOnly, 0);

  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'null-prev.jpg' };
  const slotAUrl = 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc-null_cover_a_v1?alt=media';
  let getDocCallsNull = 0;
  let targetUsed = null;
  await saveCourse(
    {
      id: 'c-null',
      title: 'Curso Previous Null',
      category: 'tecnologia',
      price: '$600 MXN',
      image: '',
      previousImage: null,
    },
    fakeFile,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => {
        getDocCallsNull += 1;
        return { exists: () => true, data: () => ({ image: slotAUrl }) };
      },
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v2',
      uploadImageFn: async (_f, opts) => {
        targetUsed = opts.targetPath;
        return { url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`, path: opts.targetPath };
      },
    }
  );
  assert.equal(getDocCallsNull, 1);
  assert.equal(targetUsed, 'courses/c-null_cover_b_v2');
});

test('7.2.3.4.3 — saveCourse rollback: prefijo firestore/, error genérico sin code y fallo de deleteImageFn', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'rb.jpg' };
  const prevUrl = 'https://firebasestorage.googleapis.com/v0/b/test/o/courses%2Fc-rb_cover_a_v1?alt=media';

  // 1) Código con prefijo firestore/permission-denied -> limpia solo la nueva imagen
  const deletedPrefixed = [];
  await assert.rejects(
    () =>
      saveCourse(
        { id: 'c-rb', title: 'Curso Prefijo', category: 'tecnologia', price: '$500 MXN', image: prevUrl, previousImage: prevUrl },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          updateDocFn: async () => {
            throw Object.assign(new Error('Prefixed rejection'), { code: 'firestore/permission-denied' });
          },
          serverTimestampFn: () => 'ts',
          generateVersionId: () => 'v-pref',
          uploadImageFn: async (_f, opts) => ({
            url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
            path: opts.targetPath,
          }),
          deleteImageFn: async (target) => {
            deletedPrefixed.push(target);
            return { deleted: true };
          },
        }
      ),
    /Prefixed rejection/
  );
  assert.deepEqual(deletedPrefixed, ['courses/c-rb_cover_b_v-pref']);

  // 2) Error genérico sin code -> conserva nueva imagen y propaga error original
  const deletedGeneric = [];
  await assert.rejects(
    () =>
      saveCourse(
        { id: 'c-rb', title: 'Curso Genérico', category: 'tecnologia', price: '$500 MXN', image: prevUrl, previousImage: prevUrl },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          updateDocFn: async () => {
            throw new Error('Unexpected generic failure');
          },
          serverTimestampFn: () => 'ts',
          generateVersionId: () => 'v-gen',
          uploadImageFn: async (_f, opts) => ({
            url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
            path: opts.targetPath,
          }),
          deleteImageFn: async (target) => {
            deletedGeneric.push(target);
            return { deleted: true };
          },
        }
      ),
    /Unexpected generic failure/
  );
  assert.deepEqual(deletedGeneric, []);

  // 3) Fallo de deleteImageFn durante rollback definitivo -> NO oculta el error original de Firestore
  await assert.rejects(
    () =>
      saveCourse(
        { id: 'c-rb', title: 'Curso DeleteErr', category: 'tecnologia', price: '$500 MXN', image: prevUrl, previousImage: prevUrl },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          updateDocFn: async () => {
            throw Object.assign(new Error('Original Firestore error'), { code: 'permission-denied' });
          },
          serverTimestampFn: () => 'ts',
          generateVersionId: () => 'v-del-err',
          uploadImageFn: async (_f, opts) => ({
            url: `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
            path: opts.targetPath,
          }),
          deleteImageFn: async () => {
            throw new Error('Storage delete exploded');
          },
        }
      ),
    /Original Firestore error/
  );
});
