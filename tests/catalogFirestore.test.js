import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  getCategories,
  createCategory,
  updateCategory,
  toggleCategoryStatus,
  reorderCategories,
  deleteCategory,
  clearCategoriesCache,
} from '../src/services/categoriesService.js';
import {
  getSpecialties,
  createSpecialty,
  updateSpecialty,
  reassignSpecialtyCategory,
  toggleSpecialtyStatus,
  reorderSpecialties,
  deleteSpecialty,
  clearSpecialtiesCache,
} from '../src/services/specialtiesService.js';
import { createCatalogLoader } from '../src/context/catalogLoader.js';
import {
  selectApprovedInitialCatalog,
  seedConfirmedCatalogToEmulator,
} from '../scripts/seed-catalog-emulator.mjs';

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
  getDocs,
  getDoc,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  writeBatch,
  serverTimestamp,
} = require('firebase/firestore');

const PROJECT_ID = 'cecati122-c7cfb';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9299';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8280';
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

function createFirestoreClientAdapter(db) {
  return {
    isLocalMemory: false,
    db,
    collection,
    getDocs,
    getDoc,
    doc,
    setDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    limit,
    writeBatch,
    serverTimestamp,
  };
}

async function clearIsolatedFirestore() {
  const res = await fetch(
    `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`No se pudo limpiar Firestore aislado: HTTP ${res.status}`);
  }
}

async function clearIsolatedAuth() {
  const res = await fetch(
    `http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`No se pudo limpiar Auth aislado: HTTP ${res.status}`);
  }
}

test('Catálogo Firestore integrado: seguridad, CRUD, dependencias, caché y migración idempotente', async (t) => {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = STORAGE_HOST;

  const adminApp = initAdmin({ projectId: PROJECT_ID }, `cat-admin-${Date.now()}`);
  const adminAuth = getAdminAuth(adminApp);
  const adminDb = getAdminFirestore(adminApp);

  const clientApp = initClient(
    {
      apiKey: 'demo-emulator-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
    },
    `cat-client-${Date.now()}`
  );
  const clientAuth = getAuth(clientApp);
  const [authHostname, authPort] = AUTH_HOST.split(':');
  connectAuthEmulator(clientAuth, `http://${authHostname}:${authPort}`, { disableWarnings: true });

  const clientDb = getFirestore(clientApp);
  const [fsHostname, fsPort] = FIRESTORE_HOST.split(':');
  connectFirestoreEmulator(clientDb, fsHostname, Number(fsPort));

  const adapter = createFirestoreClientAdapter(clientDb);

  const PASS = 'TestCatalog#2026!';
  const plainEmail = 'plain.cat@cecati122.local';
  const ownerEmail = 'owner.cat@cecati122.local';
  const backupEmail = 'backup.cat@cecati122.local';

  await clearIsolatedFirestore();
  await clearIsolatedAuth();

  const plainUser = await adminAuth.createUser({ email: plainEmail, password: PASS, emailVerified: true });
  const ownerUser = await adminAuth.createUser({ email: ownerEmail, password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(ownerUser.uid, { admin: true, adminLevel: 'owner' });
  const backupUser = await adminAuth.createUser({ email: backupEmail, password: PASS, emailVerified: true });
  await adminAuth.setCustomUserClaims(backupUser.uid, { admin: true, adminLevel: 'backup' });

  t.after(async () => {
    await signOut(clientAuth).catch(() => { });
    await deleteClient(clientApp).catch(() => { });
    await deleteAdmin(adminApp).catch(() => { });
  });

  await t.test('1. Colecciones vacías retornan [] sin fallback a fixtures', async () => {
    await signOut(clientAuth);
    clearCategoriesCache(adapter);
    clearSpecialtiesCache(adapter);

    let lastState = null;
    const loader = createCatalogLoader({
      getAdapter: () => adapter,
      onStateChange: (patch) => {
        lastState = { ...(lastState || {}), ...patch };
      },
    });
    const res = await loader.load(true);
    assert.deepEqual(res.categories, []);
    assert.deepEqual(res.specialties, []);
    assert.equal(lastState.loading, false);
    assert.equal(lastState.error, null);
  });

  await t.test('2. Seguridad: anónimo y usuario sin claims leen pero no escriben', async () => {
    await signOut(clientAuth);
    const anonCats = await getCategories(false, adapter);
    assert.deepEqual(anonCats, []);

    await assert.rejects(
      () => createCategory({ name: 'Prueba Anon', slug: 'prueba-anon', order: 1, active: true }, adapter),
      /Missing or insufficient permissions|PERMISSION_DENIED/i
    );

    await signInWithEmailAndPassword(clientAuth, plainEmail, PASS);
    const plainSpecs = await getSpecialties(false, null, adapter);
    assert.deepEqual(plainSpecs, []);

    await assert.rejects(
      () => createCategory({ name: 'Prueba Plain', slug: 'prueba-plain', order: 1, active: true }, adapter),
      /Missing or insufficient permissions|PERMISSION_DENIED/i
    );
  });

  await t.test('3. CRUD completo de categorías y especialidades como owner y backup', async () => {
    await signInWithEmailAndPassword(clientAuth, ownerEmail, PASS);
    clearCategoriesCache(adapter);
    clearSpecialtiesCache(adapter);

    const catA = await createCategory({ name: 'Área Uno', slug: 'area-uno', order: 1, active: true }, adapter);
    const catB = await createCategory({ name: 'Área Dos', slug: 'area-dos', order: 2, active: true }, adapter);
    assert.equal(catA.id, 'area-uno');
    assert.equal(catB.id, 'area-dos');

    // Rechazar nombre duplicado normalizado
    await assert.rejects(
      () => createCategory({ name: 'area uno', slug: 'area-uno-dup', order: 3, active: true }, adapter),
      /Ya existe una categoría con el nombre/
    );

    // Editar, activar/desactivar y reordenar categorías
    await updateCategory('area-uno', { name: 'Área Uno Editada', order: 1 }, adapter);
    await toggleCategoryStatus('area-dos', false, adapter);
    await reorderCategories(['area-dos', 'area-uno'], adapter);

    const catsAfter = await getCategories(false, adapter);
    assert.equal(catsAfter[0].id, 'area-dos');
    assert.equal(catsAfter[0].active, false);
    assert.equal(catsAfter[1].id, 'area-uno');
    assert.equal(catsAfter[1].name, 'Área Uno Editada');

    // Crear especialidad en categoría activa; rechazar en categoría inactiva
    await assert.rejects(
      () => createSpecialty({ name: 'Esp Inactiva', categoryId: 'area-dos', order: 1 }, adapter),
      /inactiva/
    );
    await assert.rejects(
      () => createSpecialty({ name: 'Esp Fantasma', categoryId: 'no-existe', order: 1 }, adapter),
      /no existe/
    );

    const spec1 = await createSpecialty(
      { name: 'Especialidad Alfa', shortLabel: 'Alfa', categoryId: 'area-uno', order: 1, active: true },
      adapter
    );
    assert.equal(spec1.id, 'especialidad-alfa');

    // Rechazar duplicado normalizado de especialidad
    await assert.rejects(
      () => createSpecialty({ name: 'especialidad alfa', slug: 'esp-alfa-2', categoryId: 'area-uno' }, adapter),
      /Ya existe una especialidad con el nombre/
    );

    // Rechazar eliminación de categoría con especialidades asociadas
    await assert.rejects(() => deleteCategory('area-uno', adapter), /especialidades asociadas/);

    // Backup admin puede crear, editar, reasignar, reordenar y eliminar
    await signInWithEmailAndPassword(clientAuth, backupEmail, PASS);
    await toggleCategoryStatus('area-dos', true, adapter);
    const spec2 = await createSpecialty(
      { name: 'Especialidad Beta', shortLabel: 'Beta', categoryId: 'area-uno', order: 2, active: true },
      adapter
    );
    assert.equal(spec2.id, 'especialidad-beta');

    await reassignSpecialtyCategory('especialidad-beta', 'area-dos', adapter);
    await toggleSpecialtyStatus('especialidad-beta', false, adapter);
    await reorderSpecialties(['especialidad-beta', 'especialidad-alfa'], adapter);

    const specsAfter = await getSpecialties(false, null, adapter);
    assert.equal(specsAfter[0].id, 'especialidad-beta');
    assert.equal(specsAfter[0].categoryId, 'area-dos');
    assert.equal(specsAfter[0].active, false);

    // Simular curso asociado a especialidad-alfa para verificar bloqueo de eliminación
    await adminDb.collection('courses').doc('curso-test-dep').set({
      title: 'Curso Dependiente',
      specialtyId: 'especialidad-alfa',
      status: 'active',
    });
    await assert.rejects(() => deleteSpecialty('especialidad-alfa', adapter), /cursos asociados/);

    // Backup NO tiene permiso de eliminación en Firestore
    await assert.rejects(() => deleteSpecialty('especialidad-beta', adapter), /permission-denied|PERMISSION_DENIED/i);
    await createCategory({ name: 'Area Vacia Backup', slug: 'area-vacia-backup', icon: 'ri-folder-line', order: 99, active: true }, adapter);
    await assert.rejects(() => deleteCategory('area-vacia-backup', adapter), /permission-denied|PERMISSION_DENIED/i);

    // Owner sí puede eliminar especialidad sin dependencias y categorías vacías
    await signInWithEmailAndPassword(clientAuth, ownerEmail, PASS);
    await deleteCategory('area-vacia-backup', adapter);
    await deleteSpecialty('especialidad-beta', adapter);
    await deleteCategory('area-dos', adapter);

    // Limpieza final de prueba
    await adminDb.collection('courses').doc('curso-test-dep').delete();
    await deleteSpecialty('especialidad-alfa', adapter);
    await deleteCategory('area-uno', adapter);
  });

  await t.test('4. Migración inicial idempotente y preservación de otros documentos', async () => {
    await adminDb.collection('courses').doc('curso-ajeno').set({
      title: 'Curso Preservado',
      category: 'tecnologia',
      status: 'active',
    });

    const { categories, specialties } = selectApprovedInitialCatalog();
    assert.equal(categories.length, 8);
    assert.equal(specialties.length, 7);
    assert.equal(specialties.some((s) => s.id === 'mantenimiento-automotriz' || s.id === 'cosmetologia'), false);

    const run1 = await seedConfirmedCatalogToEmulator({ dbOverride: adminDb });
    assert.equal(run1.categories.created.length, 8);
    assert.equal(run1.specialties.created.length, 7);
    assert.equal(run1.categories.rejected.length, 0);
    assert.equal(run1.specialties.rejected.length, 0);

    const run2 = await seedConfirmedCatalogToEmulator({ dbOverride: adminDb });
    assert.equal(run2.categories.created.length, 0);
    assert.equal(run2.categories.existing.length, 8);
    assert.equal(run2.specialties.created.length, 0);
    assert.equal(run2.specialties.existing.length, 7);

    // Documento modificado manualmente no debe sobrescribirse
    await adminDb.collection('categories').doc('tecnologia').update({ name: 'Tecnología Custom' });
    const run3 = await seedConfirmedCatalogToEmulator({ dbOverride: adminDb });
    assert.equal(run3.categories.rejected.length, 1);
    assert.equal(run3.categories.rejected[0].id, 'tecnologia');

    // Lectura pública tras migración ve las 8 categorías y 7 especialidades desde Firestore
    await signOut(clientAuth);
    clearCategoriesCache(adapter);
    clearSpecialtiesCache(adapter);
    const pubCats = await getCategories(false, adapter);
    const pubSpecs = await getSpecialties(false, null, adapter);
    assert.equal(pubCats.length, 8);
    assert.equal(pubSpecs.length, 7);

    // Documento ajeno preservado intacto
    const preservedCourse = await adminDb.collection('courses').doc('curso-ajeno').get();
    assert.equal(preservedCourse.exists, true);
    assert.equal(preservedCourse.data().title, 'Curso Preservado');
  });
});
