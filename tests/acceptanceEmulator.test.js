import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  validateRegistrationSchema,
  rateLimitCheck,
  checkRegistrationCooldown,
  recordRegistrationTimestamp,
} from '../src/utils/securityUtils.js';
import {
  EMPTY_SITE_CONFIG,
  getSiteConfigState,
} from '../src/services/siteConfigService.js';
import { createPreRegistration } from '../src/services/registrationService.js';
import { submitCourseRegistration } from '../src/hooks/useCourseRegistration.js';

const require = createRequire(path.resolve('package.json'));
const { initializeApp: initAdmin, deleteApp: deleteAdmin } = require('firebase-admin/app');
const { getAuth: getAdminAuth } = require('firebase-admin/auth');
const { getFirestore: getAdminFirestore } = require('firebase-admin/firestore');

const { initializeApp: initClient, deleteApp: deleteClient } = require('firebase/app');
const {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
} = require('firebase/auth');
const {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  addDoc,
  getDocs,
  getDoc,
  setDoc,
  doc,
  serverTimestamp,
  Timestamp,
} = require('firebase/firestore');

const PROJECT_ID = 'cecati122-c7cfb';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9299';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8280';

async function clearIsolatedFirestore() {
  const res = await fetch(
    `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true, `No se pudo limpiar Firestore aislado: HTTP ${res.status}`);
}

async function clearIsolatedAuth() {
  const res = await fetch(
    `http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true, `No se pudo limpiar Auth aislado: HTTP ${res.status}`);
}

test('Bloque 3A y 3B — Aceptación integrada en emulador aislado (Preinscripciones y settings/contact)', async (t) => {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;

  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  const adminApp = initAdmin({ projectId: PROJECT_ID }, `acc-admin-${Date.now()}`);
  const adminAuth = getAdminAuth(adminApp);
  const adminDb = getAdminFirestore(adminApp);

  const clientApp = initClient(
    {
      apiKey: 'demo-emulator-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
    },
    `acc-client-${Date.now()}`
  );
  const clientAuth = getAuth(clientApp);
  const [authHostname, authPort] = AUTH_HOST.split(':');
  connectAuthEmulator(clientAuth, `http://${authHostname}:${authPort}`, { disableWarnings: true });

  const clientDb = getFirestore(clientApp);
  const [fsHostname, fsPort] = FIRESTORE_HOST.split(':');
  connectFirestoreEmulator(clientDb, fsHostname, Number(fsPort));

  await clearIsolatedFirestore();
  await clearIsolatedAuth();

  const PASS = 'AcceptTest#2026!';
  const plainEmail = 'plain.accept@cecati122.local';
  const ownerEmail = 'owner.accept@cecati122.local';

  await adminAuth.createUser({ email: plainEmail, password: PASS, emailVerified: true });
  const ownerUser = await adminAuth.createUser({ email: ownerEmail, password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(ownerUser.uid, { admin: true, adminLevel: 'owner' });

  t.after(async () => {
    await signOut(clientAuth).catch(() => {});
    await deleteClient(clientApp).catch(() => {});
    await deleteAdmin(adminApp).catch(() => {});
  });

  await t.test('3A.1 Validación de esquema de preinscripción y protección anti-doble envío', () => {
    // Nombre obligatorio
    const noName = validateRegistrationSchema({
      fullName: 'Ab',
      phone: '4420001234',
      email: 'aspirante@ejemplo.local',
      courseId: 'curso-1',
    });
    assert.equal(noName.isValid, false);

    // Teléfono inválido (< 10 dígitos)
    const badPhone = validateRegistrationSchema({
      fullName: 'Aspirante Prueba',
      phone: '442000',
      email: 'aspirante@ejemplo.local',
      courseId: 'curso-1',
    });
    assert.equal(badPhone.isValid, false);

    // Correo inválido
    const badEmail = validateRegistrationSchema({
      fullName: 'Aspirante Prueba',
      phone: '4420001234',
      email: 'correo-invalido',
      courseId: 'curso-1',
    });
    assert.equal(badEmail.isValid, false);

    // Teléfono 10 dígitos + correo válido
    const validWithEmail = validateRegistrationSchema({
      fullName: 'Aspirante Prueba Uno',
      phone: '4420001234',
      email: 'aspirante@ejemplo.local',
      courseId: 'curso-1',
    });
    assert.equal(validWithEmail.isValid, true);
    assert.equal(validWithEmail.cleanPhone, '4420001234');

    // Correo vacío permitido
    const validEmptyEmail = validateRegistrationSchema({
      fullName: 'Aspirante Prueba Dos',
      phone: '4420005678',
      email: '',
      courseId: 'curso-1',
    });
    assert.equal(validEmptyEmail.isValid, true);

    // Doble envío y cooldown en cliente
    assert.equal(rateLimitCheck('test_prereg_double', 3000), true);
    assert.equal(rateLimitCheck('test_prereg_double', 3000), false);

    storageMap.clear();
    assert.equal(checkRegistrationCooldown(45).allowed, true);
    recordRegistrationTimestamp();
    const blockedCooldown = checkRegistrationCooldown(45);
    assert.equal(blockedCooldown.allowed, false);
    assert.ok(blockedCooldown.remaining > 0);
  });

  await t.test('3A.2 Firestore Rules de preRegistrations: creación validada, serverTimestamp y privacidad', async () => {
    await signOut(clientAuth);

    const ref = await addDoc(collection(clientDb, 'preRegistrations'), {
      fullName: 'Aspirante Sintetico A',
      phone: '4420001122',
      email: 'aspirante.a@ejemplo.local',
      courseId: 'ofimatica-windows-office',
      courseTitle: 'Ofimática Windows y Office',
      status: 'PENDIENTE',
      createdAt: serverTimestamp(),
    });
    assert.ok(ref.id);

    // Verificar en Admin SDK que se guardó con status PENDIENTE y Timestamp de servidor
    const stored = await adminDb.collection('preRegistrations').doc(ref.id).get();
    assert.equal(stored.exists, true);
    assert.equal(stored.data().status, 'PENDIENTE');
    assert.equal(stored.data().createdAt instanceof Timestamp || typeof stored.data().createdAt?.toDate === 'function', true);

    // Rechazo de campos adicionales no permitidos por reglas
    await assert.rejects(
      () =>
        addDoc(collection(clientDb, 'preRegistrations'), {
          fullName: 'Aspirante Sintetico B',
          phone: '4420001123',
          email: '',
          courseId: 'ofimatica-windows-office',
          courseTitle: 'Ofimática',
          status: 'PENDIENTE',
          createdAt: serverTimestamp(),
          extraField: 'no-permitido',
        }),
      (err) => err?.code === 'permission-denied'
    );

    // Rechazo de lectura anónima
    await assert.rejects(
      () => getDocs(collection(clientDb, 'preRegistrations')),
      (err) => err?.code === 'permission-denied'
    );
  });

  await t.test('3A.3 Flujo completo createPreRegistration + submitCourseRegistration (sin fallback localStorage)', async () => {
    await signOut(clientAuth);
    storageMap.clear();

    const createDeps = {
      firestoreDb: clientDb,
      collectionFn: collection,
      addDocFn: addDoc,
      serverTimestampFn: serverTimestamp,
    };

    // 1. Error de permisos -> propaga error, NO crea registro en localStorage, NO muestra éxito
    let loadingTrace = [];
    let regError = '';
    let registerSuccess = false;
    let lastRegistered = null;

    const permFail = await submitCourseRegistration({
      formData: { fullName: 'Aspirante Permiso', phone: '4420003344', email: '', preferredSchedule: '' },
      selectedCourse: { id: 'curso-1', title: 'Curso Uno' },
      submittingReg: false,
      cooldownCheckFn: () => ({ allowed: true, remaining: 0 }),
      createFn: async () => {
        const err = new Error('Missing or insufficient permissions.');
        err.code = 'permission-denied';
        return createPreRegistration(
          { fullName: 'Aspirante Permiso', phone: '4420003344', email: '', courseId: 'curso-1', courseTitle: 'Curso Uno' },
          {
            ...createDeps,
            addDocFn: async () => {
              throw err;
            },
          }
        );
      },
      setSubmittingReg: (v) => loadingTrace.push(v),
      setRegError: (v) => { regError = v; },
      setRegisterSuccess: (v) => { registerSuccess = v; },
      setLastRegistered: (v) => { lastRegistered = v; },
      resetFormData: () => {},
      resetHoneypot: () => {},
    });

    assert.equal(permFail.ok, false);
    assert.equal(registerSuccess, false);
    assert.equal(lastRegistered, null);
    assert.ok(regError.length > 0);
    assert.deepEqual(loadingTrace, [true, false]);
    assert.equal(localStorage.getItem('cecati_preregistrations'), null);

    // 2. Error de conectividad (unavailable) -> NO crea registro local y permite reintentar después
    // Esperar > 3s o usar flujo tras fallo de conectividad (rateLimitCheck solo bloquea si se llamó addDoc; aquí pasó rateLimit, así que esperamos o probamos con createFn directo)
    await new Promise((r) => setTimeout(r, 3100));
    const unavailFail = await submitCourseRegistration({
      formData: { fullName: 'Aspirante Red', phone: '4420005566', email: '', preferredSchedule: '' },
      selectedCourse: { id: 'curso-1', title: 'Curso Uno' },
      submittingReg: false,
      cooldownCheckFn: () => ({ allowed: true, remaining: 0 }),
      createFn: (payload) =>
        createPreRegistration(payload, {
          ...createDeps,
          addDocFn: async () => {
            const err = new Error('Unavailable');
            err.code = 'unavailable';
            throw err;
          },
        }),
      setSubmittingReg: () => {},
      setRegError: (v) => { regError = v; },
      setRegisterSuccess: (v) => { registerSuccess = v; },
      setLastRegistered: (v) => { lastRegistered = v; },
      resetFormData: () => {},
      resetHoneypot: () => {},
    });
    assert.equal(unavailFail.ok, false);
    assert.equal(unavailFail.code, 'unavailable');
    assert.equal(registerSuccess, false);
    assert.equal(localStorage.getItem('cecati_preregistrations'), null);

    // 3. Error de validación -> no confirma ni escribe
    await new Promise((r) => setTimeout(r, 3100));
    const valFail = await submitCourseRegistration({
      formData: { fullName: 'A', phone: '123', email: 'mal', preferredSchedule: '' },
      selectedCourse: { id: 'curso-1', title: 'Curso Uno' },
      submittingReg: false,
      cooldownCheckFn: () => ({ allowed: true, remaining: 0 }),
      createFn: (payload) => createPreRegistration(payload, createDeps),
      setSubmittingReg: () => {},
      setRegError: (v) => { regError = v; },
      setRegisterSuccess: (v) => { registerSuccess = v; },
      setLastRegistered: (v) => { lastRegistered = v; },
      resetFormData: () => {},
      resetHoneypot: () => {},
    });
    assert.equal(valFail.ok, false);
    assert.equal(registerSuccess, false);

    // 4. Doble envío en vuelo -> omitido sin crear segundo registro
    const inFlightRes = await submitCourseRegistration({
      formData: { fullName: 'Aspirante Real', phone: '4420007788', email: '', preferredSchedule: '' },
      selectedCourse: { id: 'curso-1', title: 'Curso Uno' },
      submittingReg: true,
      setSubmittingReg: () => {},
      setRegError: () => {},
      setRegisterSuccess: () => {},
      setLastRegistered: () => {},
      resetFormData: () => {},
      resetHoneypot: () => {},
    });
    assert.equal(inFlightRes.skipped, 'in_flight');

    // 5. Reintento exitoso real contra Firestore Emulator -> devuelve ID real de Firestore
    await new Promise((r) => setTimeout(r, 3100));
    let formReset = false;
    const successRes = await submitCourseRegistration({
      formData: { fullName: 'Aspirante Exitoso', phone: '4420007788', email: 'ok@ejemplo.local', preferredSchedule: '' },
      selectedCourse: { id: 'ofimatica-windows-office', title: 'Ofimática Windows y Office' },
      submittingReg: false,
      cooldownCheckFn: () => ({ allowed: true, remaining: 0 }),
      createFn: (payload) => createPreRegistration(payload, createDeps),
      setSubmittingReg: () => {},
      setRegError: (v) => { regError = v; },
      setRegisterSuccess: (v) => { registerSuccess = v; },
      setLastRegistered: (v) => { lastRegistered = v; },
      resetFormData: () => { formReset = true; },
      resetHoneypot: () => {},
    });
    assert.equal(successRes.ok, true);
    assert.equal(registerSuccess, true);
    assert.equal(formReset, true);
    assert.ok(lastRegistered?.id && !lastRegistered.id.startsWith('local_'));
    const realDoc = await adminDb.collection('preRegistrations').doc(lastRegistered.id).get();
    assert.equal(realDoc.exists, true);
    assert.equal(realDoc.data().status, 'PENDIENTE');
    assert.equal(localStorage.getItem('cecati_preregistrations'), null);
  });

  await t.test('3B. Configuración pública settings/contact en Firestore Emulator', async () => {
    await signOut(clientAuth);

    // 1. Documento ausente -> status 'missing', sin escrituras automáticas
    const missingState = await getSiteConfigState({ firestoreDb: clientDb, getDocFn: getDoc, docFn: doc });
    assert.equal(missingState.status, 'missing');
    assert.equal(missingState.exists, false);
    assert.deepEqual(missingState.config, EMPTY_SITE_CONFIG);

    const checkNoAutoCreate = await adminDb.collection('settings').doc('contact').get();
    assert.equal(checkNoAutoCreate.exists, false);

    // 2. Escritura rechazada para anónimo y usuario sin permisos
    await assert.rejects(
      () => setDoc(doc(clientDb, 'settings', 'contact'), { ...EMPTY_SITE_CONFIG, whatsapp: '4420009999' }),
      (err) => err?.code === 'permission-denied'
    );
    await signInWithEmailAndPassword(clientAuth, plainEmail, PASS);
    await assert.rejects(
      () => setDoc(doc(clientDb, 'settings', 'contact'), { ...EMPTY_SITE_CONFIG, whatsapp: '4420009999' }),
      (err) => err?.code === 'permission-denied'
    );

    // 3. Guardado autorizado por owner con los 13 campos y datos bancarios incompletos
    await signInWithEmailAndPassword(clientAuth, ownerEmail, PASS);
    const partialPayload = {
      whatsapp: '4420009999',
      facebook: '',
      phone: '4420008888',
      email: 'contacto@ejemplo.local',
      instagram: '',
      youtube: '',
      tiktok: '',
      address: 'Dirección de prueba',
      schedule: '',
      bankName: 'BANCO PRUEBA',
      bankAccountHolder: '',
      bankAccountNumber: '',
      bankClabe: '',
    };
    await setDoc(doc(clientDb, 'settings', 'contact'), partialPayload, { merge: true });

    // 4. Lectura pública posterior -> status 'exists', conserva los 13 campos sin rellenar datos ficticios
    await signOut(clientAuth);
    const existsState = await getSiteConfigState({ firestoreDb: clientDb, getDocFn: getDoc, docFn: doc });
    assert.equal(existsState.status, 'exists');
    assert.equal(existsState.exists, true);
    assert.equal(existsState.config.whatsapp, '4420009999');
    assert.equal(existsState.config.bankName, 'BANCO PRUEBA');
    assert.equal(existsState.config.bankAccountNumber, '');
    assert.equal(existsState.config.facebook, '');

    // 5. Error de permisos / conexión no se interpreta como 'missing'
    const permErrState = await getSiteConfigState({
      firestoreDb: clientDb,
      docFn: doc,
      getDocFn: async () => {
        const err = new Error('Missing or insufficient permissions.');
        err.code = 'permission-denied';
        throw err;
      },
    });
    assert.equal(permErrState.status, 'error');
    assert.equal(permErrState.exists, null);

    const connErrState = await getSiteConfigState({
      firestoreDb: clientDb,
      docFn: doc,
      getDocFn: async () => {
        const err = new Error('Failed to get document because the client is offline.');
        err.code = 'unavailable';
        throw err;
      },
    });
    assert.equal(connErrState.status, 'error');
    assert.equal(connErrState.exists, null);

    // Limpieza final de documentos de prueba en el emulador aislado
    await adminDb.collection('settings').doc('contact').delete();
  });
});
