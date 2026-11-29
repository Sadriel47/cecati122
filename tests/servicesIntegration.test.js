import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp as initAdmin, deleteApp as delAdmin } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb } from 'firebase-admin/firestore';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { ref, uploadBytes, getBytes } from 'firebase/storage';
import {
  validateEmulatorEnv,
  EMULATOR_PROJECT_ID,
} from '../scripts/bootstrap/validateEmulatorEnv.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

const VIRTUAL_CONFIG_URL = `${pathToFileURL(path.resolve('src/firebase/config.js')).href}?emulatorTest=1`;
const VIRTUAL_ENV_URL = `${pathToFileURL(path.resolve('src/config/env.js')).href}?emulatorTest=1`;

// Conecta src/firebase/config.js y src/config/env.js directamente a Firebase Emulator Suite en Node.js
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.endsWith('/firebase/config') ||
      specifier.endsWith('/firebase/config.js') ||
      (context.parentURL?.includes('/src/firebase/') && (specifier === './config.js' || specifier === './config'))
    ) {
      return { shortCircuit: true, url: VIRTUAL_CONFIG_URL };
    }
    if (
      specifier.endsWith('/config/env') ||
      specifier.endsWith('/config/env.js')
    ) {
      return { shortCircuit: true, url: VIRTUAL_ENV_URL };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      return nextResolve(`${specifier}.js`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === VIRTUAL_ENV_URL) {
      const [ah, ap] = AUTH_HOST.split(':');
      const [fh, fp] = FIRESTORE_HOST.split(':');
      const [sh, sp] = STORAGE_HOST.split(':');
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export const OFFICIAL_PROD_PROJECT_ID = '${EMULATOR_PROJECT_ID}';
          export const ALLOWED_APP_ENVS = ['development', 'ci', 'preview', 'production'];
          export const env = {
            appEnv: 'ci',
            isDev: false,
            useEmulators: true,
            allowFirebaseInit: true,
            emulators: {
              auth: { host: '${ah}', port: ${Number(ap)}, address: '${AUTH_HOST}' },
              firestore: { host: '${fh}', port: ${Number(fp)}, address: '${FIRESTORE_HOST}' },
              storage: { host: '${sh}', port: ${Number(sp)}, address: '${STORAGE_HOST}' },
            },
            appCheckSiteKey: null,
            projectId: '${EMULATOR_PROJECT_ID}',
          };
        `,
      };
    }
    if (url === VIRTUAL_CONFIG_URL) {
      const [fsHost, fsPort] = FIRESTORE_HOST.split(':');
      const [stHost, stPort] = STORAGE_HOST.split(':');
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          import { initializeApp, getApps, getApp } from 'firebase/app';
          import { getAuth, connectAuthEmulator } from 'firebase/auth';
          import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
          import { getStorage, connectStorageEmulator } from 'firebase/storage';
          export const app = getApps().length === 0
            ? initializeApp({
                apiKey: 'demo-api-key',
                authDomain: '${EMULATOR_PROJECT_ID}.firebaseapp.com',
                projectId: '${EMULATOR_PROJECT_ID}',
                storageBucket: '${EMULATOR_PROJECT_ID}.firebasestorage.app',
              })
            : getApp();
          export const auth = getAuth(app);
          export const db = getFirestore(app);
          export const storage = getStorage(app);
          connectAuthEmulator(auth, 'http://${AUTH_HOST}', { disableWarnings: true });
          connectFirestoreEmulator(db, '${fsHost}', ${Number(fsPort)});
          connectStorageEmulator(storage, '${stHost}', ${Number(stPort)});
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { auth, storage } = await import('../src/firebase/config.js');
const {
  uploadTestimonialAvatar,
  deleteTestimonial,
  deleteTestimonialAvatar,
  saveTestimonial,
} = await import('../src/services/testimonialsService.js');
const {
  getPosts,
  getAllPostsAdmin,
  getPostByIdOrSlug,
} = await import('../src/services/postsService.js');

async function clearAuthEmulator() {
  const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Auth Emulator (${res.status})`);
}

async function clearFirestoreEmulator() {
  const res = await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Firestore Emulator (${res.status})`);
}

let adminApp, adminAuth, adminDb;
const PASS = 'ServiceIntPass123!';

before(async () => {
  validateEmulatorEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
  });
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = STORAGE_HOST;

  adminApp = initAdmin({ projectId: EMULATOR_PROJECT_ID }, `svc-int-admin-${Date.now()}`);
  adminAuth = getAdminAuth(adminApp);
  adminDb = getAdminDb(adminApp);
});

after(async () => {
  await signOut(auth).catch(() => { });
  if (adminApp) await delAdmin(adminApp).catch(() => { });
});

beforeEach(async () => {
  await signOut(auth).catch(() => { });
  await clearAuthEmulator();
  await clearFirestoreEmulator();

  const owner = await adminAuth.createUser({ email: 'owner@cecati122.local', password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(owner.uid, { admin: true, adminLevel: 'owner' });
  await adminAuth.createUser({ email: 'plain@cecati122.local', password: PASS, emailVerified: true });
});

test('1. testimonialsService: deleteTestimonial elimina avatar en Storage Emulator y documento en Firestore', async () => {
  const cred = await signInWithEmailAndPassword(auth, 'owner@cecati122.local', PASS);
  await cred.user.getIdToken(true);

  const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'avatar.jpg', { type: 'image/jpeg' });
  const uploaded = await uploadTestimonialAvatar(file);
  const uploadedUrl = new URL(uploaded.url);
  assert.equal(
    ['127.0.0.1', 'localhost'].includes(uploadedUrl.hostname) && uploadedUrl.host === STORAGE_HOST,
    true,
    `La URL de Storage debe apuntar al emulador configurado (${STORAGE_HOST}), recibido: ${uploaded.url}`
  );

  const saved = await saveTestimonial({
    studentName: 'Alumno Prueba',
    comment: 'Excelente curso',
    status: 'published',
    avatar: uploaded.url,
  });

  // Eliminar sin pasar avatarUrl explícito (como lo llama useAdminTestimonials.js)
  await deleteTestimonial(saved.id);

  // Confirmar que el archivo fue eliminado de Storage Emulator y el doc de Firestore
  await assert.rejects(() => getBytes(ref(storage, uploaded.path)), /object-not-found/);
  const docSnap = await adminDb.collection('testimonials').doc(saved.id).get();
  assert.equal(docSnap.exists, false);
});

test('2. testimonialsService: deleteTestimonialAvatar ignora object-not-found, reporta warning en unauthorized y deleteTestimonial bloquea sin permisos', async () => {
  const cred = await signInWithEmailAndPassword(auth, 'owner@cecati122.local', PASS);
  await cred.user.getIdToken(true);

  // object-not-found se ignora y permite borrar doc
  await adminDb.doc('testimonials/t-missing-img').set({
    studentName: 'Sin Imagen Real',
    status: 'published',
    avatar: 'testimonials/no-existe-123.jpg',
  });
  await deleteTestimonial('t-missing-img');
  assert.equal((await adminDb.doc('testimonials/t-missing-img').get()).exists, false);

  // Sin sesión -> deleteTestimonialAvatar NO borra archivo en Storage y devuelve warning controlado
  const storageRef = ref(storage, 'testimonials/protected-avatar.jpg');
  await uploadBytes(storageRef, new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { contentType: 'image/jpeg' });
  await adminDb.doc('testimonials/t-protected').set({
    studentName: 'Protegido',
    status: 'published',
    avatar: 'testimonials/protected-avatar.jpg',
  });

  await signOut(auth);
  const anonAvatarRes = await deleteTestimonialAvatar('testimonials/protected-avatar.jpg');
  assert.equal(anonAvatarRes.deleted, false);
  assert.ok(typeof anonAvatarRes.warning === 'string' && anonAvatarRes.warning.length > 0);
  const stillExistsBytes = await getBytes(storageRef);
  assert.ok(stillExistsBytes.byteLength > 0);

  // Usuario sin claims -> Firestore Rules rechaza deleteTestimonial (permission-denied) y doc + avatar permanecen intactos
  await signInWithEmailAndPassword(auth, 'plain@cecati122.local', PASS);
  await assert.rejects(
    () => deleteTestimonial('t-protected', 'testimonials/protected-avatar.jpg'),
    (err) => err?.code === 'permission-denied' || /permission-denied|PERMISSION_DENIED/i.test(String(err?.message || ''))
  );
  assert.equal((await adminDb.doc('testimonials/t-protected').get()).exists, true);
  assert.ok((await getBytes(storageRef)).byteLength > 0);

  // Si Firestore borra como owner pero falla limpieza en Storage, retorna { ok: true, storageCleanupWarning }
  const ownerCred2 = await signInWithEmailAndPassword(auth, 'owner@cecati122.local', PASS);
  await ownerCred2.user.getIdToken(true);
  const warnRes = await deleteTestimonial('t-protected', 'testimonials/protected-avatar.jpg', {
    deleteAvatarFn: async () => ({ deleted: false, warning: 'No se pudo limpiar el avatar anterior en Storage: storage/unauthorized' }),
  });
  assert.equal(warnRes?.ok, true);
  assert.match(String(warnRes?.storageCleanupWarning || ''), /Storage/i);
  assert.equal((await adminDb.doc('testimonials/t-protected').get()).exists, false);
});

test('3. postsService: separación pública vs borradores en getPosts, getPostByIdOrSlug y getAllPostsAdmin', async () => {
  await adminDb.doc('posts/pub-1').set({
    title: 'Noticia Pública',
    slug: 'noticia-publica',
    category: 'General',
    status: 'published',
    publishedAt: '2026-11-26',
  });
  await adminDb.doc('posts/draft-1').set({
    title: 'Borrador Privado',
    slug: 'borrador-privado',
    category: 'General',
    status: 'draft',
    publishedAt: '2026-11-26',
  });

  // Visitante anónimo
  await signOut(auth);
  const pubPosts = await getPosts('todas');
  assert.equal(pubPosts.length, 1);
  assert.equal(pubPosts[0].id, 'pub-1');

  const byIdPub = await getPostByIdOrSlug('pub-1');
  assert.equal(byIdPub?.id, 'pub-1');
  const bySlugPub = await getPostByIdOrSlug('noticia-publica');
  assert.equal(bySlugPub?.id, 'pub-1');

  // Borrador por ID y por slug -> null sin exponer datos
  assert.equal(await getPostByIdOrSlug('draft-1'), null);
  assert.equal(await getPostByIdOrSlug('borrador-privado'), null);
  // Incluso si un visitante pasa includeDrafts: true, Firestore Rules bloquea la consulta
  await assert.rejects(
    () => getPostByIdOrSlug('draft-1', { includeDrafts: true }),
    (err) => err?.code === 'permission-denied' || /permission-denied|PERMISSION_DENIED/i.test(String(err?.message || ''))
  );

  // Administrador (owner)
  const cred = await signInWithEmailAndPassword(auth, 'owner@cecati122.local', PASS);
  await cred.user.getIdToken(true);

  const adminPosts = await getAllPostsAdmin();
  assert.equal(adminPosts.length, 2);
  const draftAdmin = await getPostByIdOrSlug('draft-1', { includeDrafts: true });
  assert.equal(draftAdmin?.id, 'draft-1');
});
