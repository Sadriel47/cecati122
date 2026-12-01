import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp as initAdmin, deleteApp as delAdmin } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { initializeApp as initClient, deleteApp as delClient } from 'firebase/app';
import {
  getAuth as getClientAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  getStorage as getClientStorage,
  connectStorageEmulator,
  ref,
  uploadBytes,
  getBytes,
  listAll,
  deleteObject,
} from 'firebase/storage';
import {
  validateEmulatorEnv,
  EMULATOR_PROJECT_ID,
} from '../scripts/bootstrap/validateEmulatorEnv.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

async function clearAuthEmulator() {
  const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Auth Emulator (${res.status})`);
}

async function assertStorageDenied(promise) {
  await assert.rejects(promise, (err) => {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    return code.includes('unauthorized') || /unauthorized|403|permission/i.test(msg);
  });
}

let adminApp, adminAuth;
let clientApp, clientAuth, clientStorage;
const PASS = 'StorageTestPass123!';

before(async () => {
  validateEmulatorEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
  });
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = STORAGE_HOST;

  const [stHost, stPort] = STORAGE_HOST.split(':');
  const stRes = await fetch(`http://${stHost}:${stPort}/`);
  assert.ok(stRes.status > 0);

  adminApp = initAdmin({ projectId: EMULATOR_PROJECT_ID }, `st-rules-admin-${Date.now()}`);
  adminAuth = getAdminAuth(adminApp);

  clientApp = initClient(
    {
      apiKey: 'demo-api-key',
      authDomain: `${EMULATOR_PROJECT_ID}.firebaseapp.com`,
      projectId: EMULATOR_PROJECT_ID,
      storageBucket: `${EMULATOR_PROJECT_ID}.firebasestorage.app`,
    },
    `st-rules-client-${Date.now()}`
  );
  clientAuth = getClientAuth(clientApp);
  connectAuthEmulator(clientAuth, `http://${AUTH_HOST}`, { disableWarnings: true });
  clientStorage = getClientStorage(clientApp);
  connectStorageEmulator(clientStorage, stHost, Number(stPort));
});

after(async () => {
  await signOut(clientAuth).catch(() => {});
  if (clientApp) await delClient(clientApp).catch(() => {});
  if (adminApp) await delAdmin(adminApp).catch(() => {});
});

beforeEach(async () => {
  await signOut(clientAuth).catch(() => {});
  await clearAuthEmulator();

  await adminAuth.createUser({ email: 'plain@cecati122.local', password: PASS, emailVerified: true });
  await adminAuth.createUser({ email: 'developer@cecati122.local', password: PASS, emailVerified: true });
  const owner = await adminAuth.createUser({ email: 'owner@cecati122.local', password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(owner.uid, { admin: true, adminLevel: 'owner' });
  const backup = await adminAuth.createUser({ email: 'backup@cecati122.local', password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(backup.uid, { admin: true, adminLevel: 'backup' });
});

test('1. Storage Rules: lectura pública, escritura/actualización/eliminación para owner y backup, y rechazos', async () => {
  const tinyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const tinyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  // Subida, actualización, lectura pública y eliminación por owner y backup en /courses, /posts, /testimonials
  for (const [idx, adminEmail] of ['owner@cecati122.local', 'backup@cecati122.local'].entries()) {
    const cred = await signInWithEmailAndPassword(clientAuth, adminEmail, PASS);
    await cred.user.getIdToken(true);

    for (const folder of ['courses', 'posts', 'testimonials']) {
      const fileRef = ref(clientStorage, `${folder}/test-img-${idx}.jpg`);
      await uploadBytes(fileRef, tinyJpeg, { contentType: 'image/jpeg' });
      // Actualización válida
      await uploadBytes(fileRef, tinyPng, { contentType: 'image/png' });

      // Listado permitido para owner y backup
      const listRes = await listAll(ref(clientStorage, folder));
      assert.ok(listRes.items.length >= 1);

      // Lectura individual pública (anónimo), pero listado anónimo denegado
      await signOut(clientAuth);
      const bytes = await getBytes(fileRef);
      assert.ok(bytes.byteLength > 0);
      await assertStorageDenied(listAll(ref(clientStorage, folder)));

      // Re-autenticar admin: backup puede eliminar posts y testimonials, pero NO courses (exclusivo owner)
      const reCred = await signInWithEmailAndPassword(clientAuth, adminEmail, PASS);
      await reCred.user.getIdToken(true);
      if (folder === 'courses' && adminEmail.startsWith('backup@')) {
        await assertStorageDenied(deleteObject(fileRef));
      } else {
        await deleteObject(fileRef);
      }
    }

    // MIME no permitido rechazado
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'courses/bad.txt'), new Uint8Array([1, 2, 3]), { contentType: 'text/plain' })
    );

    // Archivo de 0 bytes rechazado
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'courses/empty.jpg'), new Uint8Array(0), { contentType: 'image/jpeg' })
    );

    // Archivo > 5 MB rechazado
    const over5Mb = new Uint8Array(5 * 1024 * 1024 + 10);
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'courses/huge.webp'), over5Mb, { contentType: 'image/webp' })
    );

    // Ruta fuera de carpetas permitidas y subruta anidada rechazadas (upload y delete)
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'other/test.jpg'), tinyJpeg, { contentType: 'image/jpeg' })
    );
    await assertStorageDenied(
      deleteObject(ref(clientStorage, 'other/forbidden.jpg'))
    );
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'courses/nested/sub.jpg'), tinyJpeg, { contentType: 'image/jpeg' })
    );
    await assertStorageDenied(
      deleteObject(ref(clientStorage, 'courses/nested/sub.jpg'))
    );
  }

  // Crear archivo objetivo como owner para verificar rechazos de deleteObject
  const ownerCred = await signInWithEmailAndPassword(clientAuth, 'owner@cecati122.local', PASS);
  await ownerCred.user.getIdToken(true);
  const protectedCourseRef = ref(clientStorage, 'courses/protected-target.jpg');
  const protectedPostRef = ref(clientStorage, 'posts/protected-target.jpg');
  const protectedTestimonialRef = ref(clientStorage, 'testimonials/protected-target.jpg');
  await uploadBytes(protectedCourseRef, tinyJpeg, { contentType: 'image/jpeg' });
  await uploadBytes(protectedPostRef, tinyJpeg, { contentType: 'image/jpeg' });
  await uploadBytes(protectedTestimonialRef, tinyJpeg, { contentType: 'image/jpeg' });

  // Anónimo intentando escribir o eliminar -> rechazado
  await signOut(clientAuth);
  await assertStorageDenied(
    uploadBytes(ref(clientStorage, 'courses/anon.jpg'), tinyJpeg, { contentType: 'image/jpeg' })
  );
  await assertStorageDenied(deleteObject(protectedCourseRef));
  await assertStorageDenied(deleteObject(ref(clientStorage, 'other/forbidden.jpg')));

  // Usuario normal autenticado y developer sin claims intentando escribir o eliminar -> rechazado
  for (const unprivEmail of ['plain@cecati122.local', 'developer@cecati122.local']) {
    await signOut(clientAuth);
    const uCred = await signInWithEmailAndPassword(clientAuth, unprivEmail, PASS);
    await uCred.user.getIdToken(true);
    await assertStorageDenied(listAll(ref(clientStorage, 'courses')));
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'posts/unpriv.jpg'), tinyJpeg, { contentType: 'image/jpeg' })
    );
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, 'testimonials/unpriv.jpg'), tinyJpeg, { contentType: 'image/jpeg' })
    );
    await assertStorageDenied(deleteObject(protectedCourseRef));
    await assertStorageDenied(deleteObject(protectedPostRef));
    await assertStorageDenied(deleteObject(protectedTestimonialRef));
    await assertStorageDenied(deleteObject(ref(clientStorage, 'other/forbidden.jpg')));
  }

  // D. Claims inválidos o legacy rechazados por Storage Rules (upload y delete)
  const invalidCases = [
    { email: 'st.incomplete@cecati122.local', claims: { admin: true } },
    { email: 'st.falseowner@cecati122.local', claims: { admin: false, adminLevel: 'owner' } },
    { email: 'st.falsebackup@cecati122.local', claims: { admin: false, adminLevel: 'backup' } },
    { email: 'st.unknown@cecati122.local', claims: { admin: true, adminLevel: 'superadmin' } },
    { email: 'st.developerclaim@cecati122.local', claims: { admin: true, adminLevel: 'developer' } },
    { email: 'st.legacy@cecati122.local', claims: { role: 'ADMIN' } },
  ];

  for (const [i, item] of invalidCases.entries()) {
    await signOut(clientAuth);
    const u = await adminAuth.createUser({ email: item.email, password: PASS, emailVerified: true });
    await adminAuth.setCustomUserClaims(u.uid, item.claims);
    const cred = await signInWithEmailAndPassword(clientAuth, item.email, PASS);
    await cred.user.getIdToken(true);
    await assertStorageDenied(listAll(ref(clientStorage, 'courses')));
    await assertStorageDenied(
      uploadBytes(ref(clientStorage, `courses/invalid-${i}.jpg`), tinyJpeg, { contentType: 'image/jpeg' })
    );
    await assertStorageDenied(deleteObject(protectedCourseRef));
    await assertStorageDenied(deleteObject(ref(clientStorage, 'other/forbidden.jpg')));
  }

  // Owner conserva la capacidad de eliminar archivos en rutas autorizadas (incluyendo el residual de backup)
  await signOut(clientAuth);
  const finalOwnerCred = await signInWithEmailAndPassword(clientAuth, 'owner@cecati122.local', PASS);
  await finalOwnerCred.user.getIdToken(true);
  await deleteObject(ref(clientStorage, 'courses/test-img-1.jpg'));
  await deleteObject(protectedCourseRef);
  await deleteObject(protectedPostRef);
  await deleteObject(protectedTestimonialRef);

  // Rutas versionadas A/B sin extensión permitidas en las tres carpetas y legibles públicamente
  const versionedPaths = [
    'courses/doc-c1_cover_a_550e8400-e29b-41d4-a716-446655440000',
    'posts/doc-p1_cover_b_550e8400-e29b-41d4-a716-446655440001',
    'testimonials/doc-t1_cover_a_550e8400-e29b-41d4-a716-446655440002',
  ];
  for (const vPath of versionedPaths) {
    const vRef = ref(clientStorage, vPath);
    await uploadBytes(vRef, tinyJpeg, { contentType: 'image/jpeg' });
    await signOut(clientAuth);
    const bytes = await getBytes(vRef);
    assert.ok(bytes.byteLength > 0);
    const ownerAgain = await signInWithEmailAndPassword(clientAuth, 'owner@cecati122.local', PASS);
    await ownerAgain.user.getIdToken(true);
    await deleteObject(vRef);
  }
});
