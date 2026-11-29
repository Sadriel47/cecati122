import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  validateProductionReaderEnv,
  createReadOnlyFirebaseReader,
  EXPECTED_PROD_PROJECT_ID,
} from '../scripts/data-snapshot/config.mjs';
import {
  serializeFirestoreValue,
  deserializeFirestoreValue,
  classifyImageReference,
  stripDownloadTokens,
  sha256Hex,
  verifySha256,
} from '../scripts/data-snapshot/serializer.mjs';
import { buildReadOnlySnapshot } from '../scripts/data-snapshot/exporter.mjs';

class FakeTimestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  toDate() {
    return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000));
  }
}

test('1 y 2. Serialización/reconstrucción de Timestamp y preservación de IDs', () => {
  const ts = new FakeTimestamp(1700000000, 123000000);
  const serialized = serializeFirestoreValue({
    title: 'Curso Demo',
    createdAt: ts,
    nested: [{ updatedAt: ts }],
  });

  assert.deepEqual(serialized.createdAt, {
    __type: 'Timestamp',
    seconds: 1700000000,
    nanoseconds: 123000000,
  });

  const reconstructed = deserializeFirestoreValue(serialized, FakeTimestamp);
  assert.ok(reconstructed.createdAt instanceof FakeTimestamp);
  assert.equal(reconstructed.createdAt.seconds, 1700000000);
  assert.equal(reconstructed.nested[0].updatedAt.nanoseconds, 123000000);
});

test('3, 4 y 10. Reconocimiento de Storage, externas, locales y eliminación de tokens de descarga', () => {
  const storageUrl =
    'https://firebasestorage.googleapis.com/v0/b/cecati122-c7cfb.appspot.com/o/courses%2F123_foto.jpg?alt=media&token=secret-token-abc';
  const c1 = classifyImageReference(storageUrl);
  assert.equal(c1.kind, 'firebase_storage');
  assert.equal(c1.storagePath, 'courses/123_foto.jpg');
  assert.equal(c1.sanitizedRef.includes('secret-token-abc'), false);

  const c2 = classifyImageReference('gs://cecati122-c7cfb.appspot.com/posts/img.png');
  assert.equal(c2.kind, 'firebase_storage');
  assert.equal(c2.storagePath, 'posts/img.png');

  const c3 = classifyImageReference('/assets/img/testimonial-profile-1.png');
  assert.equal(c3.kind, 'local_asset');

  const c4 = classifyImageReference('https://images.unsplash.com/photo-123?q=80');
  assert.equal(c4.kind, 'external_url');

  assert.equal(stripDownloadTokens(storageUrl).includes('token='), false);
});

test('5. Generación y verificación SHA-256', () => {
  const payload = JSON.stringify([{ id: 'doc-1', data: { title: 'Test' } }]);
  const hash = sha256Hex(payload);
  assert.equal(hash.length, 64);
  assert.equal(verifySha256(payload, hash), true);
  assert.equal(verifySha256(payload + ' ', hash), false);
});

test('6 y 7. Rechazo de proyecto distinto y configuración accidental de emulador', () => {
  const validSa = { project_id: EXPECTED_PROD_PROJECT_ID };
  const ok = validateProductionReaderEnv({}, validSa);
  assert.equal(ok.mode, 'production-read-only');
  assert.equal(ok.projectId, EXPECTED_PROD_PROJECT_ID);

  assert.throws(
    () => validateProductionReaderEnv({}, { project_id: 'otro-proyecto' }),
    /no coincide/
  );
  assert.throws(
    () => validateProductionReaderEnv({ GCLOUD_PROJECT: 'otro-proyecto' }, validSa),
    /distinto del oficial/
  );
  assert.throws(
    () => validateProductionReaderEnv({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }, validSa),
    /Variables de emulador detectadas/
  );
  assert.throws(
    () => validateProductionReaderEnv({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }, validSa),
    /Variables de emulador detectadas/
  );
  assert.throws(
    () => validateProductionReaderEnv({ FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199' }, validSa),
    /Variables de emulador detectadas/
  );
});

test('8 y 9. Lector solo lectura sin escrituras, rechazo de colecciones prohibidas y manejo de bucket inexistente/403', async () => {
  const fakeDb = {
    collection: (name) => ({
      get: async () => ({
        docs: name === 'courses' ? [{ id: 'c1', data: () => ({ title: 'Curso A', createdAt: new FakeTimestamp(10, 0) }) }] : [],
      }),
    }),
    doc: () => ({ get: async () => ({ exists: false }) }),
  };
  const fakeStorageMissing = {
    bucket: () => ({
      getMetadata: async () => {
        const err = new Error('The specified bucket does not exist.');
        err.code = 404;
        throw err;
      },
    }),
  };

  const reader = createReadOnlyFirebaseReader(fakeDb, fakeStorageMissing);
  assert.equal(reader.readOnly, true);
  assert.equal(typeof reader.writeCollection, 'undefined');
  await assert.rejects(() => reader.readCollection('users'), /no autorizada/);
  await assert.rejects(() => reader.readSingletonDoc('system/adminBootstrap'), /no autorizado/);

  const snapMissing = await buildReadOnlySnapshot({
    reader,
    bucketName: 'cecati122-c7cfb.appspot.com',
  });
  assert.equal(snapMissing.firestoreData.courses[0].id, 'c1');
  assert.equal(snapMissing.manifest.storageAudit.state, 'does_not_exist');
  assert.equal(verifySha256(JSON.stringify(snapMissing.firestoreData.courses), snapMissing.manifest.hashes['firestore/courses.json']), true);

  // Permisos insuficientes (403)
  const fakeStorage403 = {
    bucket: () => ({
      getMetadata: async () => {
        const err = new Error('Forbidden');
        err.code = 403;
        throw err;
      },
    }),
  };
  const reader403 = createReadOnlyFirebaseReader(fakeDb, fakeStorage403);
  const snap403 = await buildReadOnlySnapshot({ reader: reader403, bucketName: 'cecati122-c7cfb.appspot.com' });
  assert.equal(snap403.manifest.storageAudit.state, 'unverifiable_permissions');
});
