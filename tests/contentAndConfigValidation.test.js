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

test('G.4.4.1 — Noticias: fallo de Firestore tras subir imagen y fallo de limpieza posterior en Storage', async () => {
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
            throw new Error('Firestore down');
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

  // Fallo de limpieza posterior -> conserva noticia actualizada con warning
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
      uploadImageFn: async () => ({
        url: 'https://firebasestorage.googleapis.com/v0/b/t/o/posts%2Fnew.jpg?alt=media',
        path: 'posts/new.jpg',
      }),
      deleteImageFn: async () => ({
        deleted: false,
        warning: 'No se pudo limpiar la imagen de la noticia en Storage: error',
      }),
    }
  );
  assert.match(res.storageCleanupWarning, /No se pudo limpiar/);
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
