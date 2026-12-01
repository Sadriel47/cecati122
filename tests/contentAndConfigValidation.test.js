import test from 'node:test';
import assert from 'node:assert/strict';
import {
  slugifyPostTitle,
  savePost,
  deletePost,
  getPosts,
  getAllPostsAdmin,
} from '../src/services/postsService.js';
import {
  uploadTestimonialAvatar,
  deleteTestimonialAvatar,
  saveTestimonial,
  deleteTestimonial,
  getTestimonials,
  getAllTestimonialsAdmin,
} from '../src/services/testimonialsService.js';
import {
  validateSiteConfigPayload,
  saveSiteConfig,
  EMPTY_SITE_CONFIG,
} from '../src/services/siteConfigService.js';

test('G.4.4.1 — Noticias: slugifyPostTitle, conservación de slug al editar título y rechazo de slug duplicado explícito', async () => {
  assert.equal(slugifyPostTitle('¡Inscripciones Abiertas 2026!'), 'inscripciones-abiertas-2026');

  // Editar título conservando slug existente
  let savedPayload = null;
  const updated = await savePost(
    {
      id: 'post-1',
      title: 'Título Editado Completamente Nuevo',
      featuredImage: 'https://example.com/a.jpg',
      status: 'published',
    },
    null,
    {
      firestoreDb: {},
      docFn: () => ({ id: 'post-1' }),
      getDocFn: async () => ({
        exists: () => true,
        data: () => ({ slug: 'slug-original-estable', featuredImage: 'https://example.com/a.jpg' }),
      }),
      updateDocFn: async (_ref, payload) => {
        savedPayload = payload;
      },
      serverTimestampFn: () => 'ts',
    }
  );
  assert.equal(updated.slug, 'slug-original-estable');
  assert.equal(savedPayload.slug, 'slug-original-estable');

  // Edición explícita a un slug ya ocupado -> debe rechazar
  await assert.rejects(
    () =>
      savePost(
        {
          id: 'post-1',
          title: 'Título',
          slug: 'slug-ocupado',
          featuredImage: 'https://example.com/a.jpg',
        },
        null,
        {
          firestoreDb: {},
          collectionFn: () => ({}),
          queryFn: () => ({}),
          whereFn: () => ({}),
          getDocsFn: async () => ({ docs: [{ id: 'post-otro' }] }),
          docFn: () => ({ id: 'post-1' }),
          getDocFn: async () => ({
            exists: () => true,
            data: () => ({ slug: 'slug-original-estable', featuredImage: 'https://example.com/a.jpg' }),
          }),
        }
      ),
    /ya está en uso/
  );
});

test('G.4.4.1 — Noticias: rechazo definitivo de Firestore limpia nueva imagen y actualización exitosa conserva la previa', async () => {
  const deletedTargets = [];
  const fakeFile = { type: 'image/jpeg', size: 1024, name: 'portada.jpg' };

  await assert.rejects(
    () =>
      savePost(
        { id: 'p-1', title: 'Noticia', slug: 'noticia', featuredImage: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fold.jpg?alt=media' },
        fakeFile,
        {
          firestoreDb: {},
          docFn: () => ({ id: 'p-1' }),
          getDocFn: async () => ({
            exists: () => true,
            data: () => ({ slug: 'noticia', featuredImage: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fold.jpg?alt=media' }),
          }),
          updateDocFn: async () => {
            throw Object.assign(new Error('Firestore down'), { code: 'permission-denied' });
          },
          serverTimestampFn: () => 'ts',
          uploadImageFn: async () => ({
            url: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fnew.jpg?alt=media',
            path: 'posts/new.jpg',
          }),
          deleteImageFn: async (target) => {
            deletedTargets.push(target);
            return { deleted: true };
          },
        }
      ),
    /Firestore down/
  );
  assert.deepEqual(deletedTargets, ['posts/new.jpg']);

  // Actualización exitosa -> conserva imagen anterior y NO llama a deleteImageFn
  const postUpdateDeletes = [];
  const res = await savePost(
    { id: 'p-1', title: 'Noticia', slug: 'noticia', featuredImage: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fold.jpg?alt=media' },
    fakeFile,
    {
      firestoreDb: {},
      docFn: () => ({ id: 'p-1' }),
      getDocFn: async () => ({
        exists: () => true,
        data: () => ({ slug: 'noticia', featuredImage: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fold.jpg?alt=media' }),
      }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      uploadImageFn: async (_f, opts) => ({
        url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
        path: opts.targetPath,
      }),
      deleteImageFn: async (target) => {
        postUpdateDeletes.push(target);
        return { deleted: true };
      },
    }
  );
  assert.match(res.featuredImage, /posts%2Fp-1_cover_a_/);
  assert.deepEqual(postUpdateDeletes, []);
});

test('G.4.4.1 — Testimonios: compresión de avatar, fallos de Firestore/Storage, vacío vs error de lectura', async () => {
  let compressedCalled = false;
  const fakeAvatar = { type: 'image/png', size: 2048, name: 'avatar.png' };

  const up = await uploadTestimonialAvatar(fakeAvatar, {
    storageInstance: {},
    compressFn: async (f) => {
      compressedCalled = true;
      return f;
    },
    refFn: (_s, p) => ({ fullPath: p }),
    uploadBytesFn: async (r) => ({ ref: r }),
    getDownloadURLFn: async (r) => `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(r.fullPath)}?alt=media`,
  });
  assert.equal(compressedCalled, true);
  assert.match(up.path, /^testimonials\//);

  // Fallo en deleteTestimonial cuando Storage falla después de deleteDoc
  const delRes = await deleteTestimonial('t-1', null, {
    firestoreDb: {},
    docFn: () => ({ id: 't-1' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ avatar: 'https://firebasestorage.googleapis.com/v0/b/t/o/testimonials%2Fa.png?alt=media' }),
    }),
    deleteDocFn: async () => {},
    deleteAvatarFn: async () => ({ deleted: false, warning: 'No se pudo limpiar el avatar anterior en Storage: err' }),
  });
  assert.equal(delRes.ok, true);
  assert.match(delRes.storageCleanupWarning, /Storage/);

  // Vacío vs Error en posts y testimonios
  const emptyT = await getTestimonials({
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    whereFn: () => ({}),
    getDocsFn: async () => [],
  });
  assert.deepEqual(emptyT, []);

  await assert.rejects(
    () =>
      getTestimonials({
        firestoreDb: {},
        collectionFn: () => ({}),
        queryFn: () => ({}),
        whereFn: () => ({}),
        getDocsFn: async () => {
          throw new Error('firestore-unavailable');
        },
      }),
    /firestore-unavailable/
  );
  await assert.rejects(
    () =>
      getAllTestimonialsAdmin({
        firestoreDb: {},
        collectionFn: () => ({}),
        getDocsFn: async () => {
          throw new Error('permission-denied');
        },
      }),
    /permission-denied/
  );
  await assert.rejects(
    () =>
      getPosts('todas', {
        firestoreDb: {},
        collectionFn: () => ({}),
        queryFn: () => ({}),
        whereFn: () => ({}),
        getDocsFn: async () => {
          throw new Error('posts-error');
        },
      }),
    /posts-error/
  );
  await assert.rejects(
    () =>
      getAllPostsAdmin({
        firestoreDb: {},
        collectionFn: () => ({}),
        getDocsFn: async () => {
          throw new Error('posts-admin-error');
        },
      }),
    /posts-admin-error/
  );
});

test('G.4.4.1 — Configuración: 13 campos, CLABE de 18 dígitos, campos bancarios opcionales y rechazo de inválidos', async () => {
  // Campos opcionales vacíos permitidos
  assert.equal(validateSiteConfigPayload({ ...EMPTY_SITE_CONFIG }).isValid, true);

  // CLABE inválida rechazada
  const badClabe = validateSiteConfigPayload({ ...EMPTY_SITE_CONFIG, bankClabe: '12345' });
  assert.equal(badClabe.isValid, false);
  assert.match(badClabe.fieldErrors.bankClabe, /18 dígitos/);

  await assert.rejects(
    () => saveSiteConfig({ ...EMPTY_SITE_CONFIG, bankClabe: '0123456789' }, { firestoreDb: {} }),
    /18 dígitos/
  );

  // 13 campos válidos con CLABE de 18 dígitos guardados correctamente
  let saved = null;
  const fullConfig = {
    whatsapp: '4420001234',
    facebook: 'https://facebook.com/cecati122',
    phone: '4420001234',
    email: 'contacto@cecati122.local',
    instagram: 'https://instagram.com/cecati122',
    youtube: 'https://youtube.com/@cecati122',
    tiktok: 'https://tiktok.com/@cecati122',
    address: 'Dirección de prueba',
    schedule: 'Lun - Vie 8:00 - 16:00',
    bankName: 'Banco Prueba',
    bankAccountHolder: 'CECATI 122',
    bankAccountNumber: '0000123456',
    bankClabe: '012345678901234567',
  };
  const res = await saveSiteConfig(fullConfig, {
    firestoreDb: {},
    docFn: () => ({ id: 'contact' }),
    setDocFn: async (_ref, payload) => {
      saved = payload;
    },
    serverTimestampFn: () => 'ts',
  });
  assert.equal(res.bankClabe, '012345678901234567');
  assert.equal(Object.keys(saved).length, 14); // 13 campos + updatedAt
});

test('7.2.3.5.2 — savePost (creación): docId anticipado con imagen, sin imagen y rollback ante rechazo definitivo vs ambiguo', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'noticia.jpg' };
  const order = [];
  const preRef = { id: 'post-pre-001' };

  // 1) Creación con imagen y docId anticipado
  const createdWithImg = await savePost(
    { title: 'Aviso Nuevo', status: 'published' },
    fakeFile,
    {
      firestoreDb: {},
      collectionFn: () => ({ path: 'posts' }),
      docFn: () => preRef,
      queryFn: () => ({}),
      whereFn: () => ({}),
      getDocsFn: async () => ({ docs: [] }),
      setDocFn: async (refArg, payload) => {
        order.push('setDoc');
        assert.equal(refArg, preRef);
        assert.match(payload.featuredImage, /posts%2Fpost-pre-001_cover_a_v-create-1/);
      },
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v-create-1',
      storageInstance: {},
      compressFn: async (f) => f,
      refFn: (_s, p) => ({ fullPath: p }),
      uploadBytesFn: async (r) => {
        order.push(`upload:${r.fullPath}`);
        return { ref: r };
      },
      getDownloadURLFn: async (r) =>
        `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(r.fullPath)}?alt=media`,
    }
  );
  assert.equal(createdWithImg.id, 'post-pre-001');
  assert.deepEqual(order, ['upload:posts/post-pre-001_cover_a_v-create-1', 'setDoc']);

  // 2) Creación sin imagen
  const createdNoImg = await savePost(
    { title: 'Aviso Sin Imagen', featuredImage: '' },
    null,
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      docFn: () => ({ id: 'post-no-img' }),
      queryFn: () => ({}),
      whereFn: () => ({}),
      getDocsFn: async () => ({ docs: [] }),
      setDocFn: async (_r, payload) => {
        assert.equal(payload.featuredImage, '');
      },
      serverTimestampFn: () => 'ts',
    }
  );
  assert.equal(createdNoImg.id, 'post-no-img');
  assert.equal(createdNoImg.featuredImage, '');

  // 3) Rechazo definitivo en creación -> limpia nueva imagen
  const deletedDef = [];
  await assert.rejects(
    () =>
      savePost({ title: 'Fail Def' }, fakeFile, {
        firestoreDb: {},
        collectionFn: () => ({}),
        docFn: () => ({ id: 'post-def' }),
        queryFn: () => ({}),
        whereFn: () => ({}),
        getDocsFn: async () => ({ docs: [] }),
        setDocFn: async () => {
          throw Object.assign(new Error('Denied'), { code: 'firestore/permission-denied' });
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-def',
        uploadImageFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteImageFn: async (t) => {
          deletedDef.push(t);
          return { deleted: true };
        },
      }),
    /Denied/
  );
  assert.deepEqual(deletedDef, ['posts/post-def_cover_a_v-def']);

  // 4) Error ambiguo en creación -> conserva nueva imagen
  const deletedAmb = [];
  await assert.rejects(
    () =>
      savePost({ title: 'Fail Amb' }, fakeFile, {
        firestoreDb: {},
        collectionFn: () => ({}),
        docFn: () => ({ id: 'post-amb' }),
        queryFn: () => ({}),
        whereFn: () => ({}),
        getDocsFn: async () => ({ docs: [] }),
        setDocFn: async () => {
          throw Object.assign(new Error('Network lost'), { code: 'unavailable' });
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-amb',
        uploadImageFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteImageFn: async (t) => {
          deletedAmb.push(t);
          return { deleted: true };
        },
      }),
    /Network lost/
  );
  assert.deepEqual(deletedAmb, []);
});

test('7.2.3.5.2 — savePost (edición): alternancia A/B, concurrencia, previousImage ausente/nulo/vacío, solo texto y fallo de lectura/subida', async () => {
  const fakeFile = { type: 'image/webp', size: 2048, name: 'post.webp' };
  const uploadedPaths = [];
  const deletedTargets = [];

  const makeEditDeps = (persistedImg, versionId) => ({
    firestoreDb: {},
    docFn: (_db, _col, id) => ({ id }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ slug: 'slug-estable', featuredImage: persistedImg }),
    }),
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
      `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(r.fullPath)}?alt=media`,
    deleteImageFn: async (t) => {
      deletedTargets.push(t);
      return { deleted: true };
    },
  });

  // Histórica + previousImage undefined -> recupera de Firestore y sube a slot A
  const rA = await savePost(
    { id: 'p-ab', title: 'Título 1' },
    fakeFile,
    makeEditDeps('https://firebasestorage.googleapis.com/v0/b/t/o/posts%2F1710000000_old.jpg?alt=media', 'v1')
  );
  assert.equal(rA.slug, 'slug-estable');
  assert.equal(uploadedPaths[0], 'posts/p-ab_cover_a_v1');

  // Slot A + previousImage null -> recupera de Firestore y sube a slot B
  const rB = await savePost(
    { id: 'p-ab', title: 'Título 2', previousImage: null },
    fakeFile,
    makeEditDeps(rA.featuredImage, 'v2')
  );
  assert.equal(uploadedPaths[1], 'posts/p-ab_cover_b_v2');

  // Slot B + previousImage '' -> recupera de Firestore y sube a slot A
  await savePost(
    { id: 'p-ab', title: 'Título 3', previousImage: '' },
    fakeFile,
    makeEditDeps(rB.featuredImage, 'v3')
  );
  assert.equal(uploadedPaths[2], 'posts/p-ab_cover_a_v3');
  assert.deepEqual(deletedTargets, []);

  // Dos cargas concurrentes sobre el mismo slot lógico -> rutas físicas únicas
  const [c1, c2] = await Promise.all([
    savePost({ id: 'p-ab', title: 'Conc 1' }, fakeFile, makeEditDeps(rA.featuredImage)),
    savePost({ id: 'p-ab', title: 'Conc 2' }, fakeFile, makeEditDeps(rA.featuredImage)),
  ]);
  assert.notEqual(c1.featuredImage, c2.featuredImage);
  assert.match(c1.featuredImage, /posts%2Fp-ab_cover_b_/);
  assert.match(c2.featuredImage, /posts%2Fp-ab_cover_b_/);

  // Edición de solo texto sin imageFile -> conserva slug y no sube imagen
  let uploadCalledText = false;
  const textOnly = await savePost(
    { id: 'p-ab', title: 'Solo Texto', featuredImage: '' },
    null,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => ({
        exists: () => true,
        data: () => ({ slug: 'slug-estable', featuredImage: '' }),
      }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      uploadImageFn: async () => {
        uploadCalledText = true;
        return { url: '', path: '' };
      },
    }
  );
  assert.equal(uploadCalledText, false);
  assert.equal(textOnly.slug, 'slug-estable');

  // Fallo de getDocFn -> detiene antes de subir imagen o modificar Firestore
  let uploadCalledErr = false;
  let updateCalledErr = false;
  await assert.rejects(
    () =>
      savePost({ id: 'p-ab', title: 'Fallo Lectura' }, fakeFile, {
        firestoreDb: {},
        docFn: (_db, _col, id) => ({ id }),
        getDocFn: async () => {
          throw new Error('Read timeout');
        },
        updateDocFn: async () => {
          updateCalledErr = true;
        },
        uploadImageFn: async () => {
          uploadCalledErr = true;
          return { url: '', path: '' };
        },
      }),
    /No se pudo verificar la noticia actual/
  );
  assert.equal(uploadCalledErr, false);
  assert.equal(updateCalledErr, false);

  // Fallo de subida -> no llama a updateDocFn
  let updateCalledUploadErr = false;
  await assert.rejects(
    () =>
      savePost({ id: 'p-ab', title: 'Fallo Subida' }, fakeFile, {
        firestoreDb: {},
        docFn: (_db, _col, id) => ({ id }),
        getDocFn: async () => ({
          exists: () => true,
          data: () => ({ slug: 'slug-estable', featuredImage: rA.featuredImage }),
        }),
        updateDocFn: async () => {
          updateCalledUploadErr = true;
        },
        uploadImageFn: async () => {
          throw new Error('Storage upload failed');
        },
      }),
    /Storage upload failed/
  );
  assert.equal(updateCalledUploadErr, false);
});

test('7.2.3.5.2 — savePost rollback edición (ambiguo + fallo deleteImageFn) y deletePost con campos históricos', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'rb.jpg' };
  const prevUrl = 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fp-rb_cover_a_v1?alt=media';

  // Error genérico sin código en updateDocFn -> conserva nueva imagen
  const deletedGen = [];
  await assert.rejects(
    () =>
      savePost({ id: 'p-rb', title: 'Genérico', previousImage: prevUrl }, fakeFile, {
        firestoreDb: {},
        docFn: (_db, _col, id) => ({ id }),
        getDocFn: async () => ({ exists: () => true, data: () => ({ slug: 'rb', featuredImage: prevUrl }) }),
        updateDocFn: async () => {
          throw new Error('Generic connection drop');
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-gen',
        uploadImageFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteImageFn: async (t) => {
          deletedGen.push(t);
          return { deleted: true };
        },
      }),
    /Generic connection drop/
  );
  assert.deepEqual(deletedGen, []);

  // Fallo de deleteImageFn durante rechazo definitivo -> NO oculta error original
  await assert.rejects(
    () =>
      savePost({ id: 'p-rb', title: 'DeleteFail', previousImage: prevUrl }, fakeFile, {
        firestoreDb: {},
        docFn: (_db, _col, id) => ({ id }),
        getDocFn: async () => ({ exists: () => true, data: () => ({ slug: 'rb', featuredImage: prevUrl }) }),
        updateDocFn: async () => {
          throw Object.assign(new Error('Original Firestore rejection'), { code: 'permission-denied' });
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-del-fail',
        uploadImageFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteImageFn: async () => {
          throw new Error('Storage delete failed');
        },
      }),
    /Original Firestore rejection/
  );

  // deletePost compatible con campos históricos imageUrl / storagePath y sin borrar URLs externas
  const deletedStorageTargets = [];
  await deletePost('p-hist-1', null, {
    firestoreDb: {},
    docFn: () => ({ id: 'p-hist-1' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ storagePath: 'posts/1700000000_legacy.jpg' }),
    }),
    deleteDocFn: async () => {},
    storageInstance: {},
    refFn: (_s, p) => ({ fullPath: p }),
    deleteObjectFn: async (r) => {
      deletedStorageTargets.push(r.fullPath);
    },
  });
  assert.deepEqual(deletedStorageTargets, ['posts/1700000000_legacy.jpg']);

  let externalDeleteCalls = 0;
  await deletePost('p-ext-1', null, {
    firestoreDb: {},
    docFn: () => ({ id: 'p-ext-1' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ imageUrl: 'https://images.unsplash.com/photo-123' }),
    }),
    deleteDocFn: async () => {},
    storageInstance: {},
    refFn: () => ({}),
    deleteObjectFn: async () => {
      externalDeleteCalls += 1;
    },
  });
  assert.equal(externalDeleteCalls, 0);
});

test('7.2.3.5.3 — saveTestimonial: creación con/sin imagen, edición A/B, sin previousAvatar, fallo getDoc, rollback y deleteTestimonial', async () => {
  const fakeFile = { type: 'image/jpeg', size: 2048, name: 'avatar.jpg' };

  // 1) Creación con imagen y docId anticipado
  const preRef = { id: 'test-pre-001' };
  const order = [];
  const createdWithAvatar = await saveTestimonial(
    { studentName: 'Laura Díaz', roleOrCourse: 'Informática', comment: 'Excelente' },
    fakeFile,
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      docFn: () => preRef,
      setDocFn: async (refArg, payload) => {
        order.push('setDoc');
        assert.equal(refArg, preRef);
        assert.match(payload.avatar, /testimonials%2Ftest-pre-001_cover_a_v-t1/);
      },
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v-t1',
      storageInstance: {},
      compressFn: async (f) => f,
      refFn: (_s, p) => ({ fullPath: p }),
      uploadBytesFn: async (r) => {
        order.push(`upload:${r.fullPath}`);
        return { ref: r };
      },
      getDownloadURLFn: async (r) =>
        `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(r.fullPath)}?alt=media`,
    }
  );
  assert.equal(createdWithAvatar.id, 'test-pre-001');
  assert.deepEqual(order, ['upload:testimonials/test-pre-001_cover_a_v-t1', 'setDoc']);

  // 2) Creación sin imagen -> fallback estático
  const createdDefault = await saveTestimonial(
    { studentName: 'Carlos Ruiz', comment: 'Muy bueno' },
    null,
    {
      firestoreDb: {},
      collectionFn: () => ({}),
      docFn: () => ({ id: 'test-default' }),
      setDocFn: async (_r, payload) => {
        assert.equal(payload.avatar, '/assets/img/testimonial-profile-1.png');
      },
      serverTimestampFn: () => 'ts',
    }
  );
  assert.equal(createdDefault.avatar, '/assets/img/testimonial-profile-1.png');

  // 3) Edición con previousAvatar explícito -> alterna a slot B y conserva anterior
  const deletedOnEdit = [];
  const editedExplicit = await saveTestimonial(
    {
      id: 'test-pre-001',
      studentName: 'Laura Díaz',
      previousAvatar: createdWithAvatar.avatar,
    },
    fakeFile,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v-t2',
      uploadAvatarFn: async (_f, opts) => ({
        url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
        path: opts.targetPath,
      }),
      deleteAvatarFn: async (t) => {
        deletedOnEdit.push(t);
        return { deleted: true };
      },
    }
  );
  assert.match(editedExplicit.avatar, /testimonials%2Ftest-pre-001_cover_b_v-t2/);
  assert.deepEqual(deletedOnEdit, []);

  // 4) Edición sin previousAvatar -> consulta Firestore y alterna desde slot B a slot A
  let targetFromRead = null;
  await saveTestimonial(
    { id: 'test-pre-001', studentName: 'Laura Díaz' },
    fakeFile,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => ({
        exists: () => true,
        data: () => ({ avatar: editedExplicit.avatar }),
      }),
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      generateVersionId: () => 'v-t3',
      uploadAvatarFn: async (_f, opts) => {
        targetFromRead = opts.targetPath;
        return {
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        };
      },
    }
  );
  assert.equal(targetFromRead, 'testimonials/test-pre-001_cover_a_v-t3');

  // 5) Edición de solo texto -> no consulta getDocFn ni sube avatar
  let readCalledText = false;
  let uploadCalledText = false;
  await saveTestimonial(
    { id: 'test-pre-001', studentName: 'Laura Editada', avatar: editedExplicit.avatar },
    null,
    {
      firestoreDb: {},
      docFn: (_db, _col, id) => ({ id }),
      getDocFn: async () => {
        readCalledText = true;
        return { exists: () => true, data: () => ({}) };
      },
      updateDocFn: async () => {},
      serverTimestampFn: () => 'ts',
      uploadAvatarFn: async () => {
        uploadCalledText = true;
        return { url: '', path: '' };
      },
    }
  );
  assert.equal(readCalledText, false);
  assert.equal(uploadCalledText, false);

  // 6) Fallo al recuperar documento -> detiene antes de subir o escribir Firestore
  let uploadCalledReadErr = false;
  let updateCalledReadErr = false;
  await assert.rejects(
    () =>
      saveTestimonial(
        { id: 'test-pre-001', studentName: 'Laura Err' },
        fakeFile,
        {
          firestoreDb: {},
          docFn: (_db, _col, id) => ({ id }),
          getDocFn: async () => {
            throw new Error('Read failed');
          },
          updateDocFn: async () => {
            updateCalledReadErr = true;
          },
          uploadAvatarFn: async () => {
            uploadCalledReadErr = true;
            return { url: '', path: '' };
          },
        }
      ),
    /No se pudo verificar el avatar actual/
  );
  assert.equal(uploadCalledReadErr, false);
  assert.equal(updateCalledReadErr, false);

  // 7) Rechazo definitivo vs error ambiguo en Firestore
  const deletedDef = [];
  await assert.rejects(
    () =>
      saveTestimonial({ studentName: 'Definitivo' }, fakeFile, {
        firestoreDb: {},
        collectionFn: () => ({}),
        docFn: () => ({ id: 't-def' }),
        setDocFn: async () => {
          throw Object.assign(new Error('Denied'), { code: 'permission-denied' });
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-def',
        uploadAvatarFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteAvatarFn: async (t) => {
          deletedDef.push(t);
          return { deleted: true };
        },
      }),
    /Denied/
  );
  assert.deepEqual(deletedDef, ['testimonials/t-def_cover_a_v-def']);

  const deletedAmb = [];
  await assert.rejects(
    () =>
      saveTestimonial({ studentName: 'Ambiguo' }, fakeFile, {
        firestoreDb: {},
        collectionFn: () => ({}),
        docFn: () => ({ id: 't-amb' }),
        setDocFn: async () => {
          throw Object.assign(new Error('Lost ACK'), { code: 'unavailable' });
        },
        serverTimestampFn: () => 'ts',
        generateVersionId: () => 'v-amb',
        uploadAvatarFn: async (_f, opts) => ({
          url: `https://firebasestorage.googleapis.com/v0/b/t/o/${encodeURIComponent(opts.targetPath)}?alt=media`,
          path: opts.targetPath,
        }),
        deleteAvatarFn: async (t) => {
          deletedAmb.push(t);
          return { deleted: true };
        },
      }),
    /Lost ACK/
  );
  assert.deepEqual(deletedAmb, []);

  // 8) deleteTestimonialAvatar con object-not-found, permisos y asset estático
  const missingRes = await deleteTestimonialAvatar('testimonials/no-existe.jpg', {
    storageInstance: {},
    refFn: (_s, p) => ({ fullPath: p }),
    deleteObjectFn: async () => {
      throw Object.assign(new Error('Not found'), { code: 'storage/object-not-found' });
    },
  });
  assert.deepEqual(missingRes, { deleted: false });

  const unauthRes = await deleteTestimonialAvatar('testimonials/protegido.jpg', {
    storageInstance: {},
    refFn: (_s, p) => ({ fullPath: p }),
    deleteObjectFn: async () => {
      throw Object.assign(new Error('Unauthorized'), { code: 'storage/unauthorized' });
    },
  });
  assert.equal(unauthRes.deleted, false);
  assert.match(unauthRes.warning, /Unauthorized/);

  let staticDeleteCalls = 0;
  await deleteTestimonial('t-static', null, {
    firestoreDb: {},
    docFn: () => ({ id: 't-static' }),
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ avatar: '/assets/img/testimonial-profile-1.png' }),
    }),
    deleteDocFn: async () => {},
    storageInstance: {},
    refFn: () => ({}),
    deleteObjectFn: async () => {
      staticDeleteCalls += 1;
    },
  });
  assert.equal(staticDeleteCalls, 0);
});
