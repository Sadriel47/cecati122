import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_IMAGE_SLOTS,
  isFirebaseStorageUrlOrPath,
  generateImageVersionId,
  extractStorageObjectPath,
  parseVersionedStoragePath,
  selectNextImageSlot,
  buildVersionedStoragePath,
  resolveNextVersionedImageTarget,
} from '../src/utils/storageUtils.js';

test('1. Sin imagen actual selecciona slot a', () => {
  assert.deepEqual(STORAGE_IMAGE_SLOTS, ['a', 'b']);
  assert.equal(selectNextImageSlot(null), 'a');
  assert.equal(selectNextImageSlot(undefined), 'a');
  assert.equal(selectNextImageSlot(''), 'a');
  assert.equal(selectNextImageSlot('   ', { folder: 'courses', docId: 'abc123' }), 'a');
});

test('2. Una URL o ruta del slot a selecciona slot b', () => {
  const prodUrlA = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2Fabc123_cover_a_v1?alt=media&token=tok-1';
  const emuUrlA = 'http://127.0.0.1:9199/v0/b/cecati122.firebasestorage.app/o/posts%2Fxyz789_cover_a_v2?alt=media&token=tok-2';
  const gsUriA = 'gs://cecati122.firebasestorage.app/testimonials/t1_cover_a_v3';
  const relPathA = 'courses/abc123_cover_a_v4';

  assert.equal(selectNextImageSlot(prodUrlA, { folder: 'courses', docId: 'abc123' }), 'b');
  assert.equal(selectNextImageSlot(emuUrlA, { folder: 'posts', docId: 'xyz789' }), 'b');
  assert.equal(selectNextImageSlot(gsUriA, { folder: 'testimonials', docId: 't1' }), 'b');
  assert.equal(selectNextImageSlot(relPathA, { folder: 'courses', docId: 'abc123' }), 'b');
});

test('3. Una URL o ruta del slot b selecciona slot a', () => {
  const prodUrlB = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2Fabc123_cover_b_v1?alt=media&token=tok-1';
  const emuUrlB = 'http://localhost:9199/v0/b/cecati122.firebasestorage.app/o/posts%2Fxyz789_cover_b_v2?alt=media&token=tok-2';
  const relPathB = 'testimonials/t1_cover_b_v3';

  assert.equal(selectNextImageSlot(prodUrlB, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(emuUrlB, { folder: 'posts', docId: 'xyz789' }), 'a');
  assert.equal(selectNextImageSlot(relPathB, { folder: 'testimonials', docId: 't1' }), 'a');
});

test('4. Una URL histórica basada en timestamp selecciona slot a', () => {
  const historicProd = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2F1710000000000_foto.jpg?alt=media&token=old';
  const historicRel = 'posts/1710000000000_portada.webp';

  assert.equal(extractStorageObjectPath(historicProd), 'courses/1710000000000_foto.jpg');
  assert.equal(parseVersionedStoragePath(historicProd), null);
  assert.equal(selectNextImageSlot(historicProd, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(historicRel, { folder: 'posts', docId: 'xyz789' }), 'a');
});

test('5. Una URL externa, estática o de otro recurso selecciona slot a', () => {
  const externalUrl = 'https://images.unsplash.com/photo-1511578314322-379afb476865?w=800';
  const spoofedExternal = 'https://evil.example.com/v0/b/x/o/courses%2Fabc123_cover_a_v1';
  const staticAsset = '/assets/img/testimonial-profile-1.png';
  const otherDocUrl = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2Fotro_cover_a_v1?alt=media';

  assert.equal(extractStorageObjectPath(externalUrl), null);
  assert.equal(extractStorageObjectPath(spoofedExternal), null);
  assert.equal(extractStorageObjectPath(staticAsset), null);

  assert.equal(selectNextImageSlot(externalUrl, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(spoofedExternal, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(staticAsset, { folder: 'testimonials', docId: 't1' }), 'a');
  assert.equal(selectNextImageSlot(otherDocUrl, { folder: 'courses', docId: 'abc123' }), 'a');

  const sameDocOtherFolder = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/posts%2Fabc123_cover_a_v1?alt=media';
  assert.equal(selectNextImageSlot(sameDocOtherFolder, { folder: 'courses', docId: 'abc123' }), 'a');
});

test('5B. extractStorageObjectPath rechaza esquemas data:, blob:, URIs arbitrarias, codificación malformada y gs:// sin objeto', () => {
  const dataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const blobUri = 'blob:http://localhost:5173/550e8400-e29b-41d4-a716-446655440000';
  const fileUri = 'file:///C:/courses/abc123_cover_a_v1';
  const ftpUri = 'ftp://example.com/courses/abc123_cover_a_v1';
  const malformedPct = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/%ZZ';
  const emptyGs = 'gs://cecati122.firebasestorage.app/';
  const noSlashGs = 'gs://cecati122.firebasestorage.app';

  assert.equal(extractStorageObjectPath(dataUri), null);
  assert.equal(extractStorageObjectPath(blobUri), null);
  assert.equal(extractStorageObjectPath(fileUri), null);
  assert.equal(extractStorageObjectPath(ftpUri), null);
  assert.equal(extractStorageObjectPath(malformedPct), null);
  assert.equal(extractStorageObjectPath(emptyGs), null);
  assert.equal(extractStorageObjectPath(noSlashGs), null);

  assert.equal(selectNextImageSlot(dataUri, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(blobUri, { folder: 'courses', docId: 'abc123' }), 'a');
  assert.equal(selectNextImageSlot(malformedPct, { folder: 'courses', docId: 'abc123' }), 'a');
});

test('6. La ruta generada respeta exactamente el formato {folder}/{docId}_cover_{slot}_{versionId}', () => {
  assert.equal(
    buildVersionedStoragePath({
      folder: 'courses',
      docId: 'abc123',
      slot: 'a',
      versionId: 'VERSION1',
    }),
    'courses/abc123_cover_a_VERSION1'
  );
  assert.equal(
    buildVersionedStoragePath({
      folder: 'posts',
      docId: 'xyz789',
      slot: 'b',
      generateVersionId: () => 'ver-2026-01',
    }),
    'posts/xyz789_cover_b_ver-2026-01'
  );

  const target = resolveNextVersionedImageTarget({
    currentImage: 'https://firebasestorage.googleapis.com/v0/b/b/o/courses%2Fabc123_cover_a_VERSION1?alt=media',
    folder: 'courses',
    docId: 'abc123',
    generateVersionId: () => 'VERSION2',
  });
  assert.deepEqual(target, {
    slot: 'b',
    versionId: 'VERSION2',
    path: 'courses/abc123_cover_b_VERSION2',
  });
});

test('7. Dos generaciones consecutivas producen rutas físicas diferentes', () => {
  const path1 = buildVersionedStoragePath({ folder: 'courses', docId: 'c-1', slot: 'a' });
  const path2 = buildVersionedStoragePath({ folder: 'courses', docId: 'c-1', slot: 'a' });

  assert.notEqual(path1, path2);
  assert.match(path1, /^courses\/c-1_cover_a_[a-zA-Z0-9_-]+$/);
  assert.match(path2, /^courses\/c-1_cover_a_[a-zA-Z0-9_-]+$/);
});

test('8. Dos cargas simultáneas al mismo slot lógico producen rutas físicas diferentes', async () => {
  const sharedCurrentImage =
    'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/posts%2Fp-1_cover_a_v10?alt=media';

  const [admin1Target, admin2Target] = await Promise.all([
    Promise.resolve().then(() =>
      resolveNextVersionedImageTarget({
        currentImage: sharedCurrentImage,
        folder: 'posts',
        docId: 'p-1',
      })
    ),
    Promise.resolve().then(() =>
      resolveNextVersionedImageTarget({
        currentImage: sharedCurrentImage,
        folder: 'posts',
        docId: 'p-1',
      })
    ),
  ]);

  assert.equal(admin1Target.slot, 'b');
  assert.equal(admin2Target.slot, 'b');
  assert.notEqual(admin1Target.versionId, admin2Target.versionId);
  assert.notEqual(admin1Target.path, admin2Target.path);
});

test('9. Los argumentos inválidos son rechazados', () => {
  assert.throws(() => buildVersionedStoragePath({ folder: '', docId: 'a', slot: 'a', versionId: 'v1' }), /folder/i);
  assert.throws(() => buildVersionedStoragePath({ folder: null, docId: 'a', slot: 'a', versionId: 'v1' }), /folder/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: '', slot: 'a', versionId: 'v1' }), /docId/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: undefined, slot: 'a', versionId: 'v1' }), /docId/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'a', slot: 'c', versionId: 'v1' }), /Slot inválido/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'a', slot: '', versionId: 'v1' }), /Slot inválido/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'a', slot: 'a', versionId: '' }), /versionId/i);
  assert.throws(() => generateImageVersionId('not-a-fn'), /función/i);
  assert.throws(() => generateImageVersionId(() => '../hack'), /versionId/i);
  assert.throws(() => generateImageVersionId(() => ''), /versionId/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'a', slot: 'a', generateVersionId: () => '../hack' }), /versionId/i);
  assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'a', slot: 'a', generateVersionId: () => '' }), /versionId/i);
});

test('10. Los identificadores y segmentos de ruta no permiten separadores ni rutas arbitrarias', () => {
  const maliciousSegments = [
    '..',
    '../secret',
    'courses/sub',
    'a\\b',
    'id%2Fextra',
    'id%5Cextra',
    'id?alt=media',
    'id#hash',
    'con espacios',
    'a\nb',
    'a\tb',
    ' a ',
  ];

  for (const bad of maliciousSegments) {
    assert.throws(() => buildVersionedStoragePath({ folder: bad, docId: 'ok', slot: 'a', versionId: 'v1' }), /folder/i);
    assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: bad, slot: 'a', versionId: 'v1' }), /docId/i);
    assert.throws(() => buildVersionedStoragePath({ folder: 'courses', docId: 'ok', slot: 'a', versionId: bad }), /versionId/i);
    assert.throws(() => selectNextImageSlot(null, { folder: bad, docId: 'ok' }), /folder/i);
    assert.throws(() => selectNextImageSlot(null, { folder: 'courses', docId: bad }), /docId/i);
  }
});

test('11. isFirebaseStorageUrlOrPath valida la carpeta real en URLs HTTP, emulador, gs:// y rutas relativas', () => {
  const prodCourses = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2Fc1_cover_a_v1?alt=media';
  const prodPosts = 'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/posts%2Fp1_cover_a_v1?alt=media';
  const emuCourses = 'http://127.0.0.1:9199/v0/b/cecati122.firebasestorage.app/o/courses%2Fc1_cover_b_v2?alt=media';
  const emuTestimonials = 'http://localhost:9199/v0/b/cecati122.firebasestorage.app/o/testimonials%2Ft1_cover_a_v1?alt=media';

  assert.equal(isFirebaseStorageUrlOrPath(prodCourses, 'courses'), true);
  assert.equal(isFirebaseStorageUrlOrPath(emuCourses, 'courses'), true);
  assert.equal(isFirebaseStorageUrlOrPath('gs://bucket/courses/c1.jpg', 'courses'), true);
  assert.equal(isFirebaseStorageUrlOrPath('courses/c1.jpg', 'courses'), true);

  // Sin folderPrefix
  assert.equal(isFirebaseStorageUrlOrPath(prodCourses), true);
  assert.equal(isFirebaseStorageUrlOrPath('https://evil.example.com/a'), false);

  // Rechaza segmentos manipulados (.., ., vacíos o subrutas anidadas)
  assert.equal(isFirebaseStorageUrlOrPath('courses/../posts/a.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('courses/../../other/a.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('courses/./a.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('courses//a.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('courses/sub/a.jpg', 'courses'), false);
  assert.equal(
    isFirebaseStorageUrlOrPath(
      'https://firebasestorage.googleapis.com/v0/b/cecati122.firebasestorage.app/o/courses%2F..%2Fposts%2Fa.jpg?alt=media',
      'courses'
    ),
    false
  );

  // Rechaza URLs válidas de Storage pero pertenecientes a otra carpeta
  assert.equal(isFirebaseStorageUrlOrPath(prodPosts, 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath(emuTestimonials, 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('gs://bucket/posts/p1.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('posts/p1.jpg', 'courses'), false);

  // Rechaza URLs externas, assets estáticos y esquemas incompatibles
  assert.equal(isFirebaseStorageUrlOrPath('https://evil.example.com/firebasestorage.googleapis.com/courses/a.jpg', 'courses'), false);
  assert.equal(isFirebaseStorageUrlOrPath('/assets/img/testimonial-profile-1.png', 'testimonials'), false);
  assert.equal(isFirebaseStorageUrlOrPath('data:image/png;base64,AAAA', 'courses'), false);
});
