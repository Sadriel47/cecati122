import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp as initializeClientApp, deleteApp as deleteClientApp } from 'firebase/app';
import {
  getAuth as getClientAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  getFirestore as getClientFirestore,
  connectFirestoreEmulator,
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import {
  AUTH_STATES,
  EMPTY_ADMIN_CAPABILITIES,
  OWNER_ADMIN_CAPABILITIES,
  BACKUP_ADMIN_CAPABILITIES,
  evaluateAdminClaims,
  resolveTokenAuthorization,
} from '../src/auth/adminAuthorization.js';
import { EMULATOR_PROJECT_ID } from '../scripts/bootstrap/validateEmulatorEnv.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

async function clearAuthEmulator() {
  const res = await fetch(
    `http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error(`Error limpiando Auth Emulator (${res.status})`);
}

async function clearFirestoreEmulator() {
  const res = await fetch(
    `http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error(`Error limpiando Firestore Emulator (${res.status})`);
}

let adminApp;
let adminAuth;
let adminDb;
let clientApp;
let clientAuth;
let clientDb;

before(async () => {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;

  adminApp = initializeAdminApp({ projectId: EMULATOR_PROJECT_ID }, `fe-auth-admin-${Date.now()}`);
  adminAuth = getAdminAuth(adminApp);
  adminDb = getAdminFirestore(adminApp);

  clientApp = initializeClientApp(
    {
      apiKey: 'demo-api-key',
      authDomain: `${EMULATOR_PROJECT_ID}.firebaseapp.com`,
      projectId: EMULATOR_PROJECT_ID,
    },
    `fe-auth-client-${Date.now()}`
  );
  clientAuth = getClientAuth(clientApp);
  connectAuthEmulator(clientAuth, `http://${AUTH_HOST}`, { disableWarnings: true });

  const [fsHost, fsPort] = FIRESTORE_HOST.split(':');
  clientDb = getClientFirestore(clientApp);
  connectFirestoreEmulator(clientDb, fsHost, Number(fsPort));
});

after(async () => {
  await signOut(clientAuth).catch(() => {});
  if (clientApp) await deleteClientApp(clientApp).catch(() => {});
  if (adminApp) await deleteAdminApp(adminApp).catch(() => {});
});

beforeEach(async () => {
  await signOut(clientAuth).catch(() => {});
  await clearAuthEmulator();
  await clearFirestoreEmulator();
});

test('1. Usuario anónimo: no autorizado', async () => {
  const res = await resolveTokenAuthorization(null);
  assert.equal(res.status, AUTH_STATES.UNAUTHENTICATED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.adminLevel, null);
});

test('2. Usuario autenticado sin claims en Auth Emulator: no autorizado', async () => {
  await adminAuth.createUser({
    email: 'plain.user@cecati122.local',
    password: 'TestPassword123!',
    emailVerified: true,
  });

  const cred = await signInWithEmailAndPassword(clientAuth, 'plain.user@cecati122.local', 'TestPassword123!');
  const res = await resolveTokenAuthorization(cred.user);

  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.adminLevel, null);
  assert.equal(res.reason, 'no-admin-claims');
});

test('3. Usuario con { admin: true, adminLevel: "owner" }: autorizado', async () => {
  const created = await adminAuth.createUser({
    email: 'owner.user@cecati122.local',
    password: 'TestPassword123!',
    emailVerified: true,
  });
  await adminAuth.setCustomUserClaims(created.uid, { admin: true, adminLevel: 'owner' });

  const cred = await signInWithEmailAndPassword(clientAuth, 'owner.user@cecati122.local', 'TestPassword123!');
  const res = await resolveTokenAuthorization(cred.user);

  assert.equal(res.status, AUTH_STATES.AUTHORIZED);
  assert.equal(res.isAdmin, true);
  assert.equal(res.adminLevel, 'owner');
});

test('4. Usuario con { admin: true, adminLevel: "backup" }: autorizado como respaldo', async () => {
  const created = await adminAuth.createUser({
    email: 'backup.user@cecati122.local',
    password: 'TestPassword123!',
    emailVerified: true,
  });
  await adminAuth.setCustomUserClaims(created.uid, { admin: true, adminLevel: 'backup' });

  const cred = await signInWithEmailAndPassword(clientAuth, 'backup.user@cecati122.local', 'TestPassword123!');
  const res = await resolveTokenAuthorization(cred.user);

  assert.equal(res.status, AUTH_STATES.AUTHORIZED);
  assert.equal(res.isAdmin, true);
  assert.equal(res.adminLevel, 'backup');
});

test('5, 6, 7. Claims incompletos, sin admin:true o con adminLevel desconocido: rechazados', async () => {
  const u1 = await adminAuth.createUser({ email: 'only.admin@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(u1.uid, { admin: true });
  let cred = await signInWithEmailAndPassword(clientAuth, 'only.admin@cecati122.local', 'TestPassword123!');
  let res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.reason, 'incomplete-claims');

  const u2 = await adminAuth.createUser({ email: 'only.level@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(u2.uid, { adminLevel: 'owner' });
  cred = await signInWithEmailAndPassword(clientAuth, 'only.level@cecati122.local', 'TestPassword123!');
  res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.reason, 'contradictory-claims');

  const u3 = await adminAuth.createUser({ email: 'super.admin@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(u3.uid, { admin: true, adminLevel: 'superadmin' });
  cred = await signInWithEmailAndPassword(clientAuth, 'super.admin@cecati122.local', 'TestPassword123!');
  res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.reason, 'unknown-admin-level');
});

test('8 y 9. Token anterior a asignación de claims no autoriza hasta renovación forzada', async () => {
  const created = await adminAuth.createUser({
    email: 'late.claims@cecati122.local',
    password: 'TestPassword123!',
    emailVerified: true,
  });

  const cred = await signInWithEmailAndPassword(clientAuth, 'late.claims@cecati122.local', 'TestPassword123!');
  const beforeClaims = await resolveTokenAuthorization(cred.user, { forceRefresh: false });
  assert.equal(beforeClaims.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(beforeClaims.isAdmin, false);

  // Asignar claims después de iniciar sesión
  await adminAuth.setCustomUserClaims(created.uid, { admin: true, adminLevel: 'owner' });

  // Sin forceRefresh conserva el token cacheado (no asume autorización)
  const cachedRes = await resolveTokenAuthorization(cred.user, { forceRefresh: false });
  assert.equal(cachedRes.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(cachedRes.isAdmin, false);

  // Con forceRefresh (getIdTokenResult(user, true)) refleja los claims actualizados
  const refreshedRes = await resolveTokenAuthorization(cred.user, { forceRefresh: true });
  assert.equal(refreshedRes.status, AUTH_STATES.AUTHORIZED);
  assert.equal(refreshedRes.isAdmin, true);
  assert.equal(refreshedRes.adminLevel, 'owner');
});

test('10 y 11. Logout limpia autorización y cambio de usuario no conserva permisos previos', async () => {
  const owner = await adminAuth.createUser({ email: 'owner.switch@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(owner.uid, { admin: true, adminLevel: 'owner' });
  await adminAuth.createUser({ email: 'regular.switch@cecati122.local', password: 'TestPassword123!', emailVerified: true });

  let cred = await signInWithEmailAndPassword(clientAuth, 'owner.switch@cecati122.local', 'TestPassword123!');
  let res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.isAdmin, true);
  assert.equal(res.adminLevel, 'owner');

  await signOut(clientAuth);
  res = await resolveTokenAuthorization(clientAuth.currentUser);
  assert.equal(res.status, AUTH_STATES.UNAUTHENTICATED);
  assert.equal(res.isAdmin, false);

  cred = await signInWithEmailAndPassword(clientAuth, 'regular.switch@cecati122.local', 'TestPassword123!');
  res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.adminLevel, null);
});

test('12. Error de red o lectura del token deniega acceso', async () => {
  const fakeFailingUser = {
    uid: 'err-user',
    getIdTokenResult: async () => {
      throw new Error('auth/network-request-failed');
    },
  };
  const res = await resolveTokenAuthorization(fakeFailingUser);
  assert.equal(res.status, AUTH_STATES.AUTHORIZATION_ERROR);
  assert.equal(res.isAdmin, false);
  assert.equal(res.adminLevel, null);
});

test('13, 14, 15, 16. Eliminación de bypass localStorage/ficticio y protección de rutas/datos', async () => {
  // 14. Cuenta ficticia con claim heredado role: 'ADMIN' sin admin:true/adminLevel no obtiene acceso
  const legacyUser = await adminAuth.createUser({
    email: 'admin@cecati122.edu.mx',
    password: 'SyntheticLegacyPassword123!',
    emailVerified: true,
  });
  await adminAuth.setCustomUserClaims(legacyUser.uid, { role: 'ADMIN' });

  const cred = await signInWithEmailAndPassword(clientAuth, 'admin@cecati122.edu.mx', 'SyntheticLegacyPassword123!');
  const res = await resolveTokenAuthorization(cred.user);
  assert.equal(res.status, AUTH_STATES.UNAUTHORIZED);
  assert.equal(res.isAdmin, false);
  assert.equal(res.reason, 'legacy-role-insufficient');

  // También evaluar directamente claims con role: 'ADMIN'
  assert.equal(evaluateAdminClaims({ role: 'ADMIN' }).authorized, false);

  // 13, 15, 16. Verificación de contrato en archivos fuente (sin bypass, sin setUser, dashboard y datos protegidos)
  const authCtxSrc = fs.readFileSync('src/context/AuthContext.jsx', 'utf8');
  const useAdminAuthSrc = fs.readFileSync('src/hooks/admin/useAdminAuth.js', 'utf8');
  const useAdminDataSrc = fs.readFileSync('src/hooks/useAdminData.js', 'utf8');
  const adminPageSrc = fs.readFileSync('src/pages/Admin.jsx', 'utf8');
  const protectedRouteSrc = fs.readFileSync('src/components/ProtectedRoute.jsx', 'utf8');

  assert.equal(authCtxSrc.includes('cecati_admin_logged'), false);
  assert.equal(authCtxSrc.includes('admin@cecati122.edu.mx'), false);
  assert.equal(authCtxSrc.includes('setUser'), false);

  assert.equal(useAdminAuthSrc.includes('cecati_admin_logged'), false);
  assert.equal(useAdminAuthSrc.includes('admin@cecati122.edu.mx'), false);
  assert.equal(useAdminAuthSrc.includes('setUser'), false);

  assert.match(useAdminDataSrc, /if\s*\(!isAuthorized\)/);
  assert.match(adminPageSrc, /authorizationStatus\s*!==\s*AUTH_STATES\.AUTHORIZED\s*\|\|\s*!isAdmin/);
  assert.match(protectedRouteSrc, /authorizationStatus\s*!==\s*AUTH_STATES\.AUTHORIZED\s*\|\|\s*!isAdmin/);
});

test('17. Lecturas públicas en Firestore Emulator siguen funcionando sin sesión administrativa', async () => {
  await adminDb.collection('courses').doc('curso-demo-1').set({
    title: 'Curso Público de Prueba',
    status: 'active',
  });
  await adminDb.collection('posts').doc('post-demo-1').set({
    title: 'Aviso Público',
    status: 'published',
  });

  // Sin usuario autenticado
  assert.equal(clientAuth.currentUser, null);

  const coursesSnap = await getDocs(query(collection(clientDb, 'courses'), where('status', '==', 'active')));
  const postsSnap = await getDocs(query(collection(clientDb, 'posts'), where('status', '==', 'published')));

  assert.equal(coursesSnap.size, 1);
  assert.equal(postsSnap.size, 1);
});

test('18. G.1.3.2 refreshAuthorization: retorno fresco coherente, errores y descarte de respuestas obsoletas', async () => {
  // 1) Owner válido -> retorna authorized + isAdmin: true + adminLevel: 'owner'
  const owner = await adminAuth.createUser({ email: 'refresh.owner@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(owner.uid, { admin: true, adminLevel: 'owner' });
  let cred = await signInWithEmailAndPassword(clientAuth, 'refresh.owner@cecati122.local', 'TestPassword123!');
  let res = await resolveTokenAuthorization(cred.user, { forceRefresh: true });
  assert.deepEqual(res, { status: AUTH_STATES.AUTHORIZED, isAdmin: true, adminLevel: 'owner', capabilities: OWNER_ADMIN_CAPABILITIES, reason: 'valid-claims' });

  // 2) Usuario sin claims -> retorna unauthorized + isAdmin: false
  await adminAuth.createUser({ email: 'refresh.plain@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  cred = await signInWithEmailAndPassword(clientAuth, 'refresh.plain@cecati122.local', 'TestPassword123!');
  res = await resolveTokenAuthorization(cred.user, { forceRefresh: true });
  assert.deepEqual(res, { status: AUTH_STATES.UNAUTHORIZED, isAdmin: false, adminLevel: null, capabilities: EMPTY_ADMIN_CAPABILITIES, reason: 'no-admin-claims' });

  // 3) Backup válido -> retorna authorized + isAdmin: true + adminLevel: 'backup'
  const backup = await adminAuth.createUser({ email: 'refresh.backup@cecati122.local', password: 'TestPassword123!', emailVerified: true });
  await adminAuth.setCustomUserClaims(backup.uid, { admin: true, adminLevel: 'backup' });
  cred = await signInWithEmailAndPassword(clientAuth, 'refresh.backup@cecati122.local', 'TestPassword123!');
  res = await resolveTokenAuthorization(cred.user, { forceRefresh: true });
  assert.deepEqual(res, { status: AUTH_STATES.AUTHORIZED, isAdmin: true, adminLevel: 'backup', capabilities: BACKUP_ADMIN_CAPABILITIES, reason: 'valid-claims' });

  // 4) Error de lectura -> retorna authorization-error + isAdmin: false
  res = await resolveTokenAuthorization({ uid: 'fail', getIdTokenResult: async () => { throw new Error('network'); } }, { forceRefresh: true });
  assert.deepEqual(res, { status: AUTH_STATES.AUTHORIZATION_ERROR, isAdmin: false, adminLevel: null, capabilities: EMPTY_ADMIN_CAPABILITIES, reason: 'token-read-error' });

  // 5, 6, 7) Verificar en AuthContext.jsx que refreshAuthorization retorna el resultado de verifyUserAuthorization (no closure previo)
  // y descarta respuestas obsoletas por cambio de usuario, logout o desmontaje
  const authCtxSrc = fs.readFileSync('src/context/AuthContext.jsx', 'utf8');
  assert.match(authCtxSrc, /return await verifyUserAuthorization\(currentUser, \{ forceRefresh: true \}\)/);
  assert.match(authCtxSrc, /if \(!mountedRef\.current \|\| requestId !== requestIdRef\.current\)/);
  assert.equal(authCtxSrc.includes('return { status: authorizationStatus'), false);
});

test('19. Usuario developer sin claims administrativas: rechazado sin capacidades de owner ni backup', async () => {
  await adminAuth.createUser({
    email: 'developer@cecati122.local',
    password: 'TestPassword123!',
    emailVerified: true,
  });

  const cred = await signInWithEmailAndPassword(clientAuth, 'developer@cecati122.local', 'TestPassword123!');
  const res = await resolveTokenAuthorization(cred.user, { forceRefresh: true });
  assert.deepEqual(res, {
    status: AUTH_STATES.UNAUTHORIZED,
    isAdmin: false,
    adminLevel: null,
    capabilities: EMPTY_ADMIN_CAPABILITIES,
    reason: 'no-admin-claims',
  });

  assert.equal(evaluateAdminClaims({ role: 'developer' }).authorized, false);
  assert.equal(evaluateAdminClaims({ admin: true, adminLevel: 'developer' }).authorized, false);
});
