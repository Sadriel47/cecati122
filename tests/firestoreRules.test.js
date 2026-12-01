import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp as initAdmin, deleteApp as delAdmin } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb } from 'firebase-admin/firestore';
import { initializeApp as initClient, deleteApp as delClient } from 'firebase/app';
import {
  getAuth as getClientAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  getFirestore as getClientDb,
  connectFirestoreEmulator,
  doc,
  collection,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  deleteField,
} from 'firebase/firestore';
import {
  validateEmulatorEnv,
  assertEmulatorsReachable,
  EMULATOR_PROJECT_ID,
} from '../scripts/bootstrap/validateEmulatorEnv.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

async function clearAuthEmulator() {
  const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Auth Emulator (${res.status})`);
}

async function clearFirestoreEmulator() {
  const res = await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Error limpiando Firestore Emulator (${res.status})`);
}

async function assertPermissionDenied(promise) {
  await assert.rejects(promise, (err) => {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    return code.includes('permission-denied') || /PERMISSION_DENIED|permission-denied/i.test(msg);
  });
}

let adminApp, adminAuth, adminDb;
let clientApp, clientAuth, clientDb;
const PASS = 'RulesTestPass123!';

const ACCOUNTS = {
  plain: { email: 'plain@cecati122.local', claims: null },
  developer: { email: 'developer@cecati122.local', claims: null },
  legacy: { email: 'legacy@cecati122.local', claims: { role: 'ADMIN' } },
  owner: { email: 'owner@cecati122.local', claims: { admin: true, adminLevel: 'owner' } },
  backup: { email: 'backup@cecati122.local', claims: { admin: true, adminLevel: 'backup' } },
  incomplete: { email: 'incomplete@cecati122.local', claims: { admin: true } },
  contradictory: { email: 'contradictory@cecati122.local', claims: { adminLevel: 'owner' } },
  unknownLevel: { email: 'unknown@cecati122.local', claims: { admin: true, adminLevel: 'superadmin' } },
};

const uids = {};

async function signInAs(key) {
  await signOut(clientAuth).catch(() => {});
  if (key === 'anon') return null;
  const cred = await signInWithEmailAndPassword(clientAuth, ACCOUNTS[key].email, PASS);
  await cred.user.getIdToken(true);
  return cred.user;
}

before(async () => {
  const cfg = validateEmulatorEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
  });
  await assertEmulatorsReachable(cfg);
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;

  adminApp = initAdmin({ projectId: EMULATOR_PROJECT_ID }, `fs-rules-admin-${Date.now()}`);
  adminAuth = getAdminAuth(adminApp);
  adminDb = getAdminDb(adminApp);

  clientApp = initClient(
    { apiKey: 'demo-api-key', authDomain: `${EMULATOR_PROJECT_ID}.firebaseapp.com`, projectId: EMULATOR_PROJECT_ID },
    `fs-rules-client-${Date.now()}`
  );
  clientAuth = getClientAuth(clientApp);
  connectAuthEmulator(clientAuth, `http://${AUTH_HOST}`, { disableWarnings: true });
  const [fsHost, fsPort] = FIRESTORE_HOST.split(':');
  clientDb = getClientDb(clientApp);
  connectFirestoreEmulator(clientDb, fsHost, Number(fsPort));
});

after(async () => {
  await signOut(clientAuth).catch(() => {});
  if (clientApp) await delClient(clientApp).catch(() => {});
  if (adminApp) await delAdmin(adminApp).catch(() => {});
});

beforeEach(async () => {
  await signOut(clientAuth).catch(() => {});
  await clearAuthEmulator();
  await clearFirestoreEmulator();

  for (const [key, info] of Object.entries(ACCOUNTS)) {
    const u = await adminAuth.createUser({ email: info.email, password: PASS, emailVerified: true });
    uids[key] = u.uid;
    if (info.claims) {
      await adminAuth.setCustomUserClaims(u.uid, info.claims);
    }
  }
});

test('1. Cursos: visibilidad pública solo active, escritura solo owner/backup, consultas públicas compatibles', async () => {
  await adminDb.doc('courses/c-active').set({ title: 'Curso Activo', category: 'tecnologia', status: 'active' });
  await adminDb.doc('courses/c-inactive').set({ title: 'Curso Inactivo', category: 'tecnologia', status: 'inactive' });
  await adminDb.doc('courses/c-draft').set({ title: 'Curso Borrador', category: 'tecnologia', status: 'draft' });

  // Anónimo, usuario normal y developer sin claims
  for (const role of ['anon', 'plain', 'developer', 'legacy', 'incomplete', 'contradictory', 'unknownLevel']) {
    await signInAs(role);
    const activeSnap = await getDoc(doc(clientDb, 'courses/c-active'));
    assert.equal(activeSnap.exists(), true);

    const publicQuerySnap = await getDocs(query(collection(clientDb, 'courses'), where('status', '==', 'active'), limit(24)));
    assert.equal(publicQuerySnap.size, 1);

    await assertPermissionDenied(getDoc(doc(clientDb, 'courses/c-inactive')));
    await assertPermissionDenied(getDoc(doc(clientDb, 'courses/c-draft')));
    await assertPermissionDenied(getDocs(collection(clientDb, 'courses')));
    await assertPermissionDenied(setDoc(doc(clientDb, 'courses/c-new'), { title: 'Hack Curso', category: 'tecnologia', status: 'active' }));
    await assertPermissionDenied(updateDoc(doc(clientDb, 'courses/c-active'), { status: 'inactive' }));
    await assertPermissionDenied(deleteDoc(doc(clientDb, 'courses/c-active')));
  }

  // Owner y Backup
  for (const adminKey of ['owner', 'backup']) {
    await signInAs(adminKey);
    const allSnap = await getDocs(collection(clientDb, 'courses'));
    assert.equal(allSnap.size, 3);
    await setDoc(doc(clientDb, `courses/c-${adminKey}`), { title: `Curso ${adminKey}`, category: 'tecnologia', status: 'draft' });
    await updateDoc(doc(clientDb, `courses/c-${adminKey}`), { status: 'active' });
    if (adminKey === 'owner') {
      await deleteDoc(doc(clientDb, `courses/c-${adminKey}`));
    } else {
      await assertPermissionDenied(deleteDoc(doc(clientDb, `courses/c-${adminKey}`)));
    }
  }

  // A. Validación de esquema de cursos vs autorización
  await signInAs('owner');
  await assertPermissionDenied(setDoc(doc(clientDb, 'courses/c-bad-short'), { title: 'AB', category: 'tecnologia', status: 'active' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'courses/c-bad-status'), { title: 'Curso Válido', category: 'tecnologia', status: 'archived' }));

  await signInAs('backup');
  await assertPermissionDenied(updateDoc(doc(clientDb, 'courses/c-active'), { title: 'A'.repeat(151) }));

  await signInAs('plain');
  await assertPermissionDenied(setDoc(doc(clientDb, 'courses/c-plain-valid'), { title: 'Curso Válido', category: 'tecnologia', status: 'active' }));
});

test('2. Noticias (posts): solo published públicas, borradores privados para admin, slug seguro', async () => {
  await adminDb.doc('posts/p-pub').set({ title: 'Aviso Publicado', slug: 'aviso-publicado', status: 'published' });
  await adminDb.doc('posts/p-draft').set({ title: 'Borrador Interno', slug: 'borrador-interno', status: 'draft' });

  for (const role of ['anon', 'plain', 'developer', 'legacy']) {
    await signInAs(role);
    const pubList = await getDocs(query(collection(clientDb, 'posts'), where('status', '==', 'published')));
    assert.equal(pubList.size, 1);

    const slugPub = await getDocs(query(collection(clientDb, 'posts'), where('status', '==', 'published'), where('slug', '==', 'borrador-interno'), limit(1)));
    assert.equal(slugPub.size, 0);

    await assertPermissionDenied(getDoc(doc(clientDb, 'posts/p-draft')));
    await assertPermissionDenied(getDocs(collection(clientDb, 'posts')));
    await assertPermissionDenied(setDoc(doc(clientDb, 'posts/p-hack'), { title: 'X', slug: 'x', status: 'published' }));
  }

  for (const adminKey of ['owner', 'backup']) {
    await signInAs(adminKey);
    const draftSnap = await getDoc(doc(clientDb, 'posts/p-draft'));
    assert.equal(draftSnap.exists(), true);
    const allPosts = await getDocs(collection(clientDb, 'posts'));
    assert.equal(allPosts.size, 2);
    await setDoc(doc(clientDb, `posts/p-${adminKey}`), { title: 'Nuevo Post', slug: `nuevo-${adminKey}`, status: 'draft' });
    await updateDoc(doc(clientDb, `posts/p-${adminKey}`), { status: 'published' });
    await deleteDoc(doc(clientDb, `posts/p-${adminKey}`));
  }

  // B. Validación de esquema de noticias vs autorización
  await signInAs('owner');
  await assertPermissionDenied(setDoc(doc(clientDb, 'posts/p-empty-title'), { title: '', slug: 'slug-valido', status: 'published' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'posts/p-empty-slug'), { title: 'Título Válido', slug: '', status: 'published' }));

  await signInAs('backup');
  await assertPermissionDenied(setDoc(doc(clientDb, 'posts/p-bad-status'), { title: 'Título Válido', slug: 'slug-valido', status: 'archived' }));

  await signInAs('plain');
  await assertPermissionDenied(setDoc(doc(clientDb, 'posts/p-plain-valid'), { title: 'Título Válido', slug: 'slug-valido', status: 'published' }));
});

test('3. Testimonios, categorías, especialidades y settings/contact', async () => {
  await adminDb.doc('testimonials/t-pub').set({ studentName: 'Ana', status: 'published' });
  await adminDb.doc('testimonials/t-hid').set({ studentName: 'Luis', status: 'hidden' });
  await adminDb.doc('categories/tecnologia').set({ id: 'tecnologia', name: 'Tecnología', active: true, order: 1 });
  await adminDb.doc('specialties/informatica').set({ id: 'informatica', categoryId: 'tecnologia', name: 'Informática', active: true, order: 1 });
  await adminDb.doc('settings/contact').set({ whatsapp: '4426617408', bankName: 'BANORTE' });
  await adminDb.doc('settings/private').set({ internalNote: 'solo-owner' });

  for (const unprivRole of ['plain', 'developer']) {
    await signInAs(unprivRole);
    assert.equal((await getDocs(query(collection(clientDb, 'testimonials'), where('status', '==', 'published')))).size, 1);
    await assertPermissionDenied(getDoc(doc(clientDb, 'testimonials/t-hid')));
    await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-x'), { studentName: 'X', status: 'published' }));

    assert.equal((await getDoc(doc(clientDb, 'categories/tecnologia'))).exists(), true);
    assert.equal((await getDoc(doc(clientDb, 'specialties/informatica'))).exists(), true);
    assert.equal((await getDoc(doc(clientDb, 'settings/contact'))).exists(), true);
    await assertPermissionDenied(getDoc(doc(clientDb, 'settings/private')));

    await assertPermissionDenied(setDoc(doc(clientDb, 'categories/hack'), { name: 'Hack' }));
    await assertPermissionDenied(deleteDoc(doc(clientDb, 'categories/tecnologia')));
    await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/hack'), { name: 'Hack' }));
    await assertPermissionDenied(deleteDoc(doc(clientDb, 'specialties/informatica')));
    await assertPermissionDenied(updateDoc(doc(clientDb, 'settings/contact'), { bankAccountNumber: '999999' }));
    await assertPermissionDenied(deleteDoc(doc(clientDb, 'settings/contact')));
  }

  // Backup: puede crear/editar categorías y especialidades, pero NO eliminar, NO leer settings privados ni modificar settings/contact
  await signInAs('backup');
  await assertPermissionDenied(getDoc(doc(clientDb, 'settings/private')));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'settings/contact'), { whatsapp: '4420000000' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'settings/contact'), { whatsapp: '4420000000' }, { merge: true }));
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'settings/contact')));
  await setDoc(doc(clientDb, 'categories/nueva'), { id: 'nueva', name: 'Nueva', active: true, order: 2 });
  await updateDoc(doc(clientDb, 'categories/nueva'), { name: 'Nueva Editada' });
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'categories/nueva')));
  await setDoc(doc(clientDb, 'specialties/nueva-spec'), { id: 'nueva-spec', categoryId: 'nueva', name: 'Nueva Spec', active: true, order: 1 });
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'specialties/nueva-spec')));

  // Owner: puede leer settings privados, actualizar settings/contact y eliminar categorías/especialidades
  await signInAs('owner');
  assert.equal((await getDoc(doc(clientDb, 'settings/private'))).exists(), true);
  await updateDoc(doc(clientDb, 'settings/contact'), { whatsapp: '4420000000' });
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'settings/contact')));
  await deleteDoc(doc(clientDb, 'specialties/nueva-spec'));
  await deleteDoc(doc(clientDb, 'categories/nueva'));
});

test('3B. Validación de esquema en categories, specialties y testimonials (positivos, negativos e históricos)', async () => {
  // Documentos históricos mínimos sin campos opcionales
  await adminDb.doc('categories/hist-cat').set({ name: 'Histórica', order: 0, active: true });
  await adminDb.doc('specialties/hist-spec').set({ name: 'Esp Histórica', categoryId: 'hist-cat', order: 0, active: true });
  await adminDb.doc('testimonials/hist-test').set({ studentName: 'Alumno Histórico', status: 'published' });

  await signInAs('backup');

  // Positivos: actualización de documentos históricos y creación con campos opcionales válidos
  await updateDoc(doc(clientDb, 'categories/hist-cat'), { name: 'Histórica Actualizada', id: 'hist-cat', slug: 'hist-cat', updatedAt: serverTimestamp() });
  await updateDoc(doc(clientDb, 'specialties/hist-spec'), { name: 'Esp Histórica Editada', keywords: ['oficio'], provisional: true });
  await updateDoc(doc(clientDb, 'testimonials/hist-test'), { rating: 5, comment: 'Excelente curso', status: 'draft' });
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/hist-cat'), { id: 'hist-cat-otro' }));

  await setDoc(doc(clientDb, 'categories/cat-valida'), {
    id: 'cat-valida',
    slug: 'cat-valida',
    name: 'Categoría Válida',
    icon: 'ri-folder-line',
    order: 1,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(clientDb, 'specialties/spec-valida'), {
    id: 'spec-valida',
    slug: 'spec-valida',
    name: 'Especialidad Válida',
    shortLabel: 'Válida',
    categoryId: 'cat-valida',
    icon: 'ri-book-line',
    keywords: Array.from({ length: 30 }, (_, idx) => `kw-${idx + 1}`),
    order: 1,
    active: true,
    provisional: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(clientDb, 'testimonials/test-valido'), {
    studentName: 'María López',
    status: 'hidden',
    roleOrCourse: 'Egresada',
    title: 'Buen taller',
    comment: 'Recomendado',
    rating: 4,
    avatar: '/assets/img/testimonial-profile-1.webp',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Negativos categories: campos obligatorios ausentes, tipos incorrectos, rangos, opcionales, deleteField e inmutabilidad id/slug
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-no-name'), { order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-empty-name'), { name: '', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-num-name'), { name: 123, order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-long-name'), { name: 'A'.repeat(81), order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-no-order'), { name: 'Sin Orden', active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-str-order'), { name: 'Orden Str', order: '1', active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-neg-order'), { name: 'Negativa', order: -1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-no-active'), { name: 'Sin Activo', order: 1 }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-bad-active'), { name: 'Mala', order: 1, active: 'true' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-bad-icon'), { name: 'Icono', order: 1, active: true, icon: 'i'.repeat(81) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-bad-id'), { id: 'x'.repeat(121), name: 'Id Largo', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-bad-slug'), { slug: 's'.repeat(121), name: 'Slug Largo', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'categories/cat-bad-ts'), { name: 'TS', order: 1, active: true, createdAt: '2026-01-01' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { id: 'otro-id' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { slug: 'otro-slug' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { id: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { slug: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { name: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { order: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'categories/cat-valida'), { active: deleteField() }));

  // Negativos specialties: campos obligatorios ausentes, tipos incorrectos, keywords (límite/elementos), opcionales, deleteField e inmutabilidad id/slug
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-no-cat'), { name: 'Sin Cat', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-empty-cat'), { name: 'Cat Vacía', categoryId: '', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-long-cat'), { name: 'Cat Larga', categoryId: 'c'.repeat(121), order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-no-name'), { categoryId: 'cat-valida', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-long-name'), { name: 'B'.repeat(101), categoryId: 'cat-valida', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-no-order'), { name: 'Sin Orden', categoryId: 'cat-valida', active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-neg-order'), { name: 'Neg', categoryId: 'cat-valida', order: -1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-no-active'), { name: 'Sin Activo', categoryId: 'cat-valida', order: 1 }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-bad-short'), { name: 'Short', shortLabel: 's'.repeat(81), categoryId: 'cat-valida', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-bad-icon'), { name: 'Icon', icon: 'i'.repeat(81), categoryId: 'cat-valida', order: 1, active: true }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-bad-prov'), { name: 'Prov', categoryId: 'cat-valida', order: 1, active: true, provisional: 'true' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-bad-kw'), { name: 'Kw', categoryId: 'cat-valida', order: 1, active: true, keywords: 'no-lista' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-kw-31'), { name: 'Kw31', categoryId: 'cat-valida', order: 1, active: true, keywords: Array.from({ length: 31 }, (_, idx) => `k-${idx}`) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-kw-elem'), { name: 'KwElem', categoryId: 'cat-valida', order: 1, active: true, keywords: ['valida', 123] }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'specialties/spec-bad-ts'), { name: 'TS', categoryId: 'cat-valida', order: 1, active: true, updatedAt: 12345 }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { id: 'otro-id' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { slug: 'otro-slug' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { id: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { slug: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { categoryId: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'specialties/spec-valida'), { name: deleteField() }));

  // Negativos testimonials: campos obligatorios, opcionales, límites, deleteField y tipos
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-missing-name'), { status: 'published' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-no-name'), { studentName: '', status: 'published' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-num-name'), { studentName: 99, status: 'published' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-long-name'), { studentName: 'C'.repeat(101), status: 'published' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-missing-status'), { studentName: 'Ana' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-status'), { studentName: 'Ana', status: 'archived' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-role'), { studentName: 'Ana', status: 'published', roleOrCourse: 'r'.repeat(151) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-title'), { studentName: 'Ana', status: 'published', title: 't'.repeat(151) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-comment'), { studentName: 'Ana', status: 'published', comment: 'c'.repeat(2001) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-avatar'), { studentName: 'Ana', status: 'published', avatar: 'a'.repeat(1001) }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-rating-0'), { studentName: 'Ana', status: 'published', rating: 0 }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-rating-6'), { studentName: 'Ana', status: 'published', rating: 6 }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-rating-str'), { studentName: 'Ana', status: 'published', rating: '5' }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-rating-null'), { studentName: 'Ana', status: 'published', rating: null }));
  await assertPermissionDenied(setDoc(doc(clientDb, 'testimonials/t-bad-ts'), { studentName: 'Ana', status: 'published', createdAt: 'hoy' }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'testimonials/test-valido'), { studentName: deleteField() }));
  await assertPermissionDenied(updateDoc(doc(clientDb, 'testimonials/test-valido'), { status: deleteField() }));

  // Sin autenticación ni claims admin: no pueden escribir documentos aunque cumplan esquema válido
  for (const roleKey of ['anon', 'plain', 'legacy']) {
    await signInAs(roleKey);
    await assertPermissionDenied(setDoc(doc(clientDb, `categories/no-auth-${roleKey}`), { name: 'Válida', order: 1, active: true }));
    await assertPermissionDenied(setDoc(doc(clientDb, `specialties/no-auth-${roleKey}`), { name: 'Válida', categoryId: 'cat-valida', order: 1, active: true }));
    await assertPermissionDenied(setDoc(doc(clientDb, `testimonials/no-auth-${roleKey}`), { studentName: 'Válida', status: 'published' }));
  }

  await signInAs('backup');

  // Backup puede eliminar testimonios válidos pero NO categorías/especialidades
  await deleteDoc(doc(clientDb, 'testimonials/test-valido'));
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'specialties/spec-valida')));
  await assertPermissionDenied(deleteDoc(doc(clientDb, 'categories/cat-valida')));

  // Owner limpia categorías/especialidades de prueba
  await signInAs('owner');
  await deleteDoc(doc(clientDb, 'specialties/spec-valida'));
  await deleteDoc(doc(clientDb, 'categories/cat-valida'));
});

test('4. Preinscripciones: creación pública validada, privacidad y actualización restringida a estado', async () => {
  const validPayload = {
    fullName: 'Juan Pérez García',
    phone: '4421234567',
    email: '',
    courseId: 'curso-1',
    courseTitle: 'Informática Básica',
    status: 'PENDIENTE',
    createdAt: serverTimestamp(),
  };

  // Anónimo: creación válida (sin email y con email válido)
  await signInAs('anon');
  const createdRef = await addDoc(collection(clientDb, 'preRegistrations'), validPayload);
  await addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, email: 'juan@ejemplo.com' });

  // Rechazos de creación inválida
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, fullName: 'ab' }));
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, phone: '12345' }));
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, email: 'correo-invalido' }));
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, status: 'INSCRITO' }));
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, extraField: 'malicioso' }));
  await assertPermissionDenied(addDoc(collection(clientDb, 'preRegistrations'), { ...validPayload, createdAt: new Date() }));

  // Usuario anónimo, normal y developer no pueden leer ni actualizar
  await assertPermissionDenied(getDoc(createdRef));
  await assertPermissionDenied(getDocs(collection(clientDb, 'preRegistrations')));
  for (const unprivRole of ['plain', 'developer']) {
    await signInAs(unprivRole);
    await assertPermissionDenied(getDoc(createdRef));
    await assertPermissionDenied(updateDoc(createdRef, { status: 'CONTACTADO', updatedAt: serverTimestamp() }));
  }

  // Administrador: puede leer, actualizar SOLO status + updatedAt, no alterar datos originales ni usar estado inválido
  await signInAs('owner');
  const adminSnap = await getDoc(createdRef);
  assert.equal(adminSnap.exists(), true);
  await updateDoc(createdRef, { status: 'CONTACTADO', updatedAt: serverTimestamp() });
  await assertPermissionDenied(updateDoc(createdRef, { status: 'INSCRITO', fullName: 'Alterado', updatedAt: serverTimestamp() }));
  await assertPermissionDenied(updateDoc(createdRef, { status: 'INSCRITO', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertPermissionDenied(updateDoc(createdRef, { status: 'INVENTADO', updatedAt: serverTimestamp() }));

  // C. Eliminación administrativa de preinscripciones
  await signInAs('anon');
  await assertPermissionDenied(deleteDoc(createdRef));
  await signInAs('plain');
  await assertPermissionDenied(deleteDoc(createdRef));
  await signInAs('developer');
  await assertPermissionDenied(deleteDoc(createdRef));

  await signInAs('owner');
  await deleteDoc(createdRef);

  await signInAs('anon');
  const secondRef = await addDoc(collection(clientDb, 'preRegistrations'), validPayload);
  await signInAs('backup');
  await updateDoc(secondRef, { status: 'CONTACTADO', updatedAt: serverTimestamp() });
  await assertPermissionDenied(deleteDoc(secondRef));
  await signInAs('owner');
  await deleteDoc(secondRef);
});

test('5. Usuarios y colecciones internas del sistema', async () => {
  await adminDb.doc(`users/${uids.plain}`).set({ note: 'perfil propio' });
  await adminDb.doc(`users/${uids.owner}`).set({ note: 'perfil owner' });
  await adminDb.doc(`users/${uids.backup}`).set({ note: 'perfil backup' });
  await adminDb.doc('system/adminBootstrap').set({ status: 'completed', ownerUid: uids.owner });
  await adminDb.doc(`adminUsers/${uids.owner}`).set({ uid: uids.owner, adminLevel: 'owner', status: 'active' });
  await adminDb.doc(`adminAuditLogs/bootstrap-owner-${uids.owner}`).set({ action: 'OWNER_BOOTSTRAP' });

  // Usuario normal y developer sin claims: leen propio perfil, no ajeno, no escriben rol, no leen ni escriben sistema
  for (const unprivRole of ['plain', 'developer']) {
    await signInAs(unprivRole);
    await assertPermissionDenied(getDoc(doc(clientDb, `users/${uids.owner}`)));
    await assertPermissionDenied(setDoc(doc(clientDb, `users/${uids[unprivRole]}`), { role: 'ADMIN' }, { merge: true }));
    await assertPermissionDenied(getDoc(doc(clientDb, 'system/adminBootstrap')));
    await assertPermissionDenied(getDoc(doc(clientDb, `adminUsers/${uids.owner}`)));
    await assertPermissionDenied(getDoc(doc(clientDb, `adminAuditLogs/bootstrap-owner-${uids.owner}`)));
    await assertPermissionDenied(setDoc(doc(clientDb, 'adminUsers/hack'), { adminLevel: 'owner' }));
  }
  await signInAs('plain');
  assert.equal((await getDoc(doc(clientDb, `users/${uids.plain}`))).exists(), true);

  // Backup: lee solo su propio perfil; NO lee adminUsers, adminAuditLogs, system/adminBootstrap ni perfiles ajenos
  await signInAs('backup');
  assert.equal((await getDoc(doc(clientDb, `users/${uids.backup}`))).exists(), true);
  await assertPermissionDenied(getDoc(doc(clientDb, `users/${uids.plain}`)));
  await assertPermissionDenied(getDoc(doc(clientDb, `adminUsers/${uids.owner}`)));
  await assertPermissionDenied(getDoc(doc(clientDb, `adminAuditLogs/bootstrap-owner-${uids.owner}`)));
  await assertPermissionDenied(getDoc(doc(clientDb, 'system/adminBootstrap')));
  await assertPermissionDenied(setDoc(doc(clientDb, 'adminAuditLogs/hack'), { action: 'FAKE' }));

  // Owner: lee users, adminUsers, adminAuditLogs y system/adminBootstrap; NO escribe colecciones del sistema desde cliente
  await signInAs('owner');
  assert.equal((await getDoc(doc(clientDb, `users/${uids.plain}`))).exists(), true);
  assert.equal((await getDoc(doc(clientDb, `adminUsers/${uids.owner}`))).exists(), true);
  assert.equal((await getDoc(doc(clientDb, `adminAuditLogs/bootstrap-owner-${uids.owner}`))).exists(), true);
  assert.equal((await getDoc(doc(clientDb, 'system/adminBootstrap'))).exists(), true);
  await assertPermissionDenied(setDoc(doc(clientDb, 'system/adminBootstrap'), { status: 'pending' }, { merge: true }));
});

test('6. Colección histórica registrations: cerrada completamente para todas las identidades', async () => {
  const existingId = 'hist-reg-1';
  const existingRef = doc(clientDb, `registrations/${existingId}`);
  const validLegacyPayload = { fullName: 'Alumno Histórico', phone: '5512345678' };

  await adminDb.doc(`registrations/${existingId}`).set(validLegacyPayload);

  // Anónimo, usuario autenticado normal, developer sin claims, owner y backup: lectura y escritura completamente DENEGADAS
  for (const identity of ['anon', 'plain', 'developer', 'owner', 'backup']) {
    await signInAs(identity);
    await assertPermissionDenied(getDoc(existingRef));
    await assertPermissionDenied(getDocs(collection(clientDb, 'registrations')));
    await assertPermissionDenied(setDoc(doc(clientDb, `registrations/new-${identity}`), validLegacyPayload));
    await assertPermissionDenied(addDoc(collection(clientDb, 'registrations'), validLegacyPayload));
    await assertPermissionDenied(updateDoc(existingRef, { fullName: 'Alterado' }));
    await assertPermissionDenied(deleteDoc(existingRef));
  }

  assert.equal((await adminDb.doc(`registrations/${existingId}`).get()).exists, true);
});
