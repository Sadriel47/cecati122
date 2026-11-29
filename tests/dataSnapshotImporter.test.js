import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  validateImporterTargetEnv,
  assertAllEmulatorsReachable,
  loadAndValidateSanitizedSnapshot,
  importSnapshotToFirestoreEmulator,
  verifyImportedFirestore,
  ensureSyntheticAuthUser,
  buildAndWriteImportReport,
} from '../scripts/data-snapshot/importer.mjs';
import { sanitizeSnapshot, writeSanitizedSnapshotBundle } from '../scripts/data-snapshot/sanitizer.mjs';
import { sha256Hex } from '../scripts/data-snapshot/serializer.mjs';
import { EMULATOR_PROJECT_ID } from '../scripts/bootstrap/validateEmulatorEnv.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

const TEST_ROOT = path.resolve('.tmp/snapshots/importer-test-suite');

function makeRawSynthetic() {
  return {
    manifest: {
      schemaVersion: 1,
      sourceProjectId: 'cecati122-c7cfb',
      exportedAt: '2026-11-26T20:00:00.000Z',
      sanitized: false,
      storageAudit: { bucket: 'cecati122-c7cfb.appspot.com', state: 'does_not_exist', exists: false, objectCount: null },
    },
    firestoreData: {
      courses: [
        {
          id: 'curso-imp-1',
          data: {
            title: 'Soldadura Industrial',
            category: 'industrial',
            specialtyId: 'spec-imp-1',
            status: 'active',
            image: 'https://images.unsplash.com/photo-1?q=80',
            createdAt: { __type: 'Timestamp', seconds: 1700000000, nanoseconds: 0 },
          },
        },
      ],
      posts: [
        {
          id: 'post-imp-1',
          data: {
            title: 'Convocatoria',
            slug: 'convocatoria',
            status: 'published',
            featuredImage: '/assets/img/hero.jpg',
          },
        },
      ],
      testimonials: [
        {
          id: 'test-imp-1',
          data: {
            studentName: 'Persona Real Ficticia',
            comment: 'Gran formación.',
            status: 'published',
            avatar: '/assets/img/testimonial-profile-1.png',
          },
        },
      ],
      preRegistrations: [
        {
          id: 'reg-imp-1',
          data: {
            fullName: 'Nombre Prueba',
            phone: '5551112233',
            email: 'persona@gmail.com',
            courseId: 'curso-imp-1',
            courseTitle: 'Soldadura Industrial',
            status: 'PENDIENTE',
            createdAt: { __type: 'Timestamp', seconds: 1700000100, nanoseconds: 0 },
          },
        },
      ],
      categories: [{ id: 'industrial', data: { name: 'Industrial', active: true, order: 1 } }],
      specialties: [{ id: 'spec-imp-1', data: { categoryId: 'industrial', name: 'Soldadura', active: true, order: 1 } }],
    },
    singletons: {
      'settings/contact': {
        id: 'contact',
        path: 'settings/contact',
        data: {
          whatsapp: '4429998888',
          phone: '+52 442 999 8888',
          email: 'real@dgcft.sems.gob.mx',
          bankName: 'BANORTE',
          bankAccountHolder: 'CECATI 122',
          bankAccountNumber: '1056897860',
          bankClabe: '072680010568978601',
        },
      },
    },
    storageObjects: [],
  };
}

async function clearAuthEmulator() {
  const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Auth Emulator (${res.status})`);
}

async function clearFirestoreEmulator() {
  const res = await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Firestore Emulator (${res.status})`);
}

let app, auth, db;

before(async () => {
  const envCfg = validateImporterTargetEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: STORAGE_HOST,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
  });
  await assertAllEmulatorsReachable(envCfg);

  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = STORAGE_HOST;

  app = initializeApp({ projectId: EMULATOR_PROJECT_ID }, `importer-test-${Date.now()}`);
  auth = getAuth(app);
  db = getFirestore(app);
});

after(async () => {
  if (app) await deleteApp(app).catch(() => {});
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearAuthEmulator();
  await clearFirestoreEmulator();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
});

test('1-5 y 15. Rechazo de snapshot inválido: sin sanitized, hash malo, archivo faltante, colección privada, PII residual y Storage no disponible', () => {
  const clean = sanitizeSnapshot(makeRawSynthetic());
  const dir = path.join(TEST_ROOT, 'clean-base');
  writeSanitizedSnapshotBundle(clean, dir);

  // 1. Sin sanitized: true
  const mPath = path.join(dir, 'manifest.json');
  const mOrig = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  fs.writeFileSync(mPath, JSON.stringify({ ...mOrig, sanitized: false }, null, 2));
  assert.throws(() => loadAndValidateSanitizedSnapshot(dir), /sanitized !== true/);
  fs.writeFileSync(mPath, JSON.stringify(mOrig, null, 2));

  // 2. Hash incorrecto
  const coursesPath = path.join(dir, 'firestore', 'courses.json');
  const coursesOrig = fs.readFileSync(coursesPath, 'utf8');
  fs.writeFileSync(coursesPath, JSON.stringify([{ id: 'curso-imp-1', data: { title: 'Alterado' } }]));
  assert.throws(() => loadAndValidateSanitizedSnapshot(dir), /Hash SHA-256 inválido/);
  fs.writeFileSync(coursesPath, coursesOrig);

  // 3. Archivo faltante
  fs.unlinkSync(coursesPath);
  assert.throws(() => loadAndValidateSanitizedSnapshot(dir), /Archivo declarado faltante/);
  fs.writeFileSync(coursesPath, coursesOrig);

  // 4. Colección privada (users)
  const dirPriv = path.join(TEST_ROOT, 'priv-col');
  const cleanPriv = sanitizeSnapshot(makeRawSynthetic());
  writeSanitizedSnapshotBundle(cleanPriv, dirPriv);
  fs.writeFileSync(path.join(dirPriv, 'firestore', 'users.json'), '[]');
  const mPriv = JSON.parse(fs.readFileSync(path.join(dirPriv, 'manifest.json'), 'utf8'));
  mPriv.files.push('firestore/users.json');
  mPriv.hashes['firestore/users.json'] = '0'.repeat(64);
  fs.writeFileSync(path.join(dirPriv, 'manifest.json'), JSON.stringify(mPriv, null, 2));
  assert.throws(() => loadAndValidateSanitizedSnapshot(dirPriv), /Hash SHA-256 inválido|Colección privada/);

  // 5. PII residual (aunque hash y sanitized: true estuvieran manipulados)
  const dirPii = path.join(TEST_ROOT, 'pii-residual');
  writeSanitizedSnapshotBundle(sanitizeSnapshot(makeRawSynthetic()), dirPii);
  const piiPosts = [{ id: 'p-pii', data: { title: 'Contacto real@gmail.com', status: 'published' } }];
  fs.writeFileSync(path.join(dirPii, 'firestore', 'posts.json'), JSON.stringify(piiPosts));
  const mPii = JSON.parse(fs.readFileSync(path.join(dirPii, 'manifest.json'), 'utf8'));
  mPii.hashes['firestore/posts.json'] = sha256Hex(JSON.stringify(piiPosts));
  fs.writeFileSync(path.join(dirPii, 'manifest.json'), JSON.stringify(mPii, null, 2));
  assert.throws(() => loadAndValidateSanitizedSnapshot(dirPii), /PII o secretos detectados/);

  // 15. Rechazo de objetos Storage reales declarados
  const dirStorage = path.join(TEST_ROOT, 'storage-declared');
  writeSanitizedSnapshotBundle(sanitizeSnapshot(makeRawSynthetic()), dirStorage);
  const mSt = JSON.parse(fs.readFileSync(path.join(dirStorage, 'manifest.json'), 'utf8'));
  mSt.storageAudit = { bucket: 'cecati122-c7cfb.appspot.com', exists: true, objectCount: 2 };
  fs.writeFileSync(path.join(dirStorage, 'manifest.json'), JSON.stringify(mSt, null, 2));
  assert.throws(() => loadAndValidateSanitizedSnapshot(dirStorage), /Firebase Storage reales/);
});

test('6, 7, 8. Rechazo de configuración de producción, host remoto y variables contradictorias', () => {
  const valid = {
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: STORAGE_HOST,
  };

  assert.throws(() => validateImporterTargetEnv(valid, { target: 'production' }), /prohibido/);
  assert.throws(() => validateImporterTargetEnv({ ...valid, NODE_ENV: 'production' }), /entorno de producción/);
  assert.throws(() => validateImporterTargetEnv({ ...valid, VITE_USE_EMULATORS: 'false' }), /contradictoria/);
  assert.throws(
    () => validateImporterTargetEnv({ ...valid, FIREBASE_STORAGE_EMULATOR_HOST: 'storage.googleapis.com:443' }),
    /Solo se permiten hosts locales/
  );
  assert.throws(
    () => validateImporterTargetEnv({ ...valid, GOOGLE_APPLICATION_CREDENTIALS: 'serviceAccountKey.json' }),
    /GOOGLE_APPLICATION_CREDENTIALS/
  );
});

test('9-14, 16-18. Importación idempotente en Emulator Suite, Timestamp, conservación local, Auth sintético y reporte sin secretos', async () => {
  const clean = sanitizeSnapshot(makeRawSynthetic());
  const dir = path.join(TEST_ROOT, 'valid-clean');
  writeSanitizedSnapshotBundle(clean, dir);

  const envCfg = validateImporterTargetEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: STORAGE_HOST,
  });

  // Documento local previo ajeno al snapshot que debe conservarse por defecto
  await db.doc('courses/curso-local-ajeno').set({ title: 'Curso Local Propio', status: 'active' });

  const loaded = loadAndValidateSanitizedSnapshot(dir);
  const stats1 = await importSnapshotToFirestoreEmulator({ db, snapshot: loaded, TimestampClass: Timestamp });
  assert.equal(stats1.created, 7); // 6 colecciones (1 doc c/u) + settings/contact
  assert.equal(stats1.preservedLocal, 1);

  // Verificar preservación de IDs, Timestamp y settings/contact
  const courseSnap = await db.doc('courses/curso-imp-1').get();
  assert.equal(courseSnap.exists, true);
  assert.ok(courseSnap.data().createdAt instanceof Timestamp);
  assert.equal(courseSnap.data().createdAt.seconds, 1700000000);

  const settingsSnap = await db.doc('settings/contact').get();
  assert.equal(settingsSnap.exists, true);
  assert.equal(settingsSnap.data().bankAccountNumber, '0000000000');

  // 12. Idempotencia con documentos idénticos
  const stats2 = await importSnapshotToFirestoreEmulator({ db, snapshot: loaded, TimestampClass: Timestamp });
  assert.equal(stats2.created, 0);
  assert.equal(stats2.updated, 0);
  assert.equal(stats2.unchanged, 7);
  assert.equal(stats2.preservedLocal, 1);

  // 13. Actualización controlada de documentos diferentes
  await db.doc('courses/curso-imp-1').update({ title: 'Título Desactualizado' });
  const stats3 = await importSnapshotToFirestoreEmulator({ db, snapshot: loaded, TimestampClass: Timestamp });
  assert.equal(stats3.updated, 1);
  assert.equal((await db.doc('courses/curso-imp-1').get()).data().title, 'Soldadura Industrial');

  // 14. Documento local ajeno sigue intacto
  assert.equal((await db.doc('courses/curso-local-ajeno').get()).exists, true);

  // 17. Verificación posterior
  const verification = await verifyImportedFirestore({ db, snapshot: loaded });
  assert.equal(verification.passed, true);
  assert.equal(verification.verifiedCounts.courses, 2); // 1 del snapshot + 1 local ajeno

  // 16. Usuario sintético en Auth Emulator
  const synthUser = await ensureSyntheticAuthUser({ auth, email: 'snapshot.admin@cecati122.local', adminLevel: 'owner' });
  assert.equal(synthUser.created, true);
  const reloadedUser = await auth.getUser(synthUser.uid);
  assert.deepEqual(reloadedUser.customClaims, { admin: true, adminLevel: 'owner' });

  // 18. Reporte sin secretos ni PII
  const { report, reportPath } = buildAndWriteImportReport({
    snapshot: loaded,
    envConfig: envCfg,
    importStats: stats1,
    verification,
    syntheticAuth: synthUser,
    reportDir: path.join(TEST_ROOT, 'reports'),
  });
  const reportText = fs.readFileSync(reportPath, 'utf8');
  assert.equal(reportText.includes('password'), false);
  assert.equal(reportText.includes('gmail.com'), false);
  assert.equal(reportText.includes('1056897860'), false);
  assert.equal(report.verification.passed, true);
});
