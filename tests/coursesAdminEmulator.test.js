import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import {
  getStorage,
  connectStorageEmulator,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
  getMetadata,
} from 'firebase/storage';
import { saveCourse, updateCourseStatus, deleteCourse } from '../src/services/coursesService.js';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9329';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8310';
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9429';
const PROJECT_ID = 'cecati122-c7cfb';

async function createAdminAuthUser() {
  const email = `course-audit-${Date.now()}@cecati122.local`;
  const password = 'AuditPassword123!';
  const createRes = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  const created = await createRes.json();
  assert.ok(created.localId, 'Debe crear usuario en Auth Emulator');

  await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({
        localId: created.localId,
        customAttributes: JSON.stringify({ admin: true, adminLevel: 'owner' }),
      }),
    }
  );
  return { email, password };
}

test('G.4.3.1 — Integración aislada de Cursos: subida, reemplazo sin huérfanos, toggle active/inactive y deleteCourse', async () => {
  const app = initializeApp(
    {
      apiKey: 'fake-api-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
      storageBucket: `${PROJECT_ID}.appspot.com`,
    },
    `courses-audit-${Date.now()}`
  );

  const auth = getAuth(app);
  const db = getFirestore(app);
  const storage = getStorage(app);

  const [ah, ap] = AUTH_HOST.split(':');
  const [fh, fp] = FS_HOST.split(':');
  const [sh, sp] = ST_HOST.split(':');

  connectAuthEmulator(auth, `http://${ah}:${ap}`, { disableWarnings: true });
  connectFirestoreEmulator(db, fh, Number(fp));
  connectStorageEmulator(storage, sh, Number(sp));

  try {
    const { email, password } = await createAdminAuthUser();
    await signInWithEmailAndPassword(auth, email, password);

    const deps = {
      firestoreDb: db,
      storageInstance: storage,
      collectionFn: collection,
      docFn: doc,
      getDocFn: getDoc,
      addDocFn: addDoc,
      updateDocFn: updateDoc,
      deleteDocFn: deleteDoc,
      serverTimestampFn: serverTimestamp,
      refFn: ref,
      uploadBytesFn: uploadBytes,
      getDownloadURLFn: getDownloadURL,
      deleteObjectFn: deleteObject,
      compressFn: async (f) => f,
    };

    // 1. Crear curso subiendo imagen 1 a Storage Emulator
    const file1 = new File([new Uint8Array([1, 2, 3, 4])], 'portada1.jpg', { type: 'image/jpeg' });
    const created = await saveCourse(
      {
        title: 'Soldadura Industrial',
        category: 'metal-mecanica',
        price: '$1,500 MXN',
        shift: 'Matutino',
        status: 'active',
      },
      file1,
      deps
    );
    assert.ok(created.id);
    assert.ok(created.image.includes('/v0/b/'));

    const path1 = decodeURIComponent(created.image.split('/o/')[1].split('?')[0]);
    const meta1 = await getMetadata(ref(storage, path1));
    assert.equal(meta1.fullPath, path1);

    // 2. Reemplazar imagen con archivo 2 -> archivo 1 debe eliminarse de Storage
    const file2 = new File([new Uint8Array([5, 6, 7, 8])], 'portada2.png', { type: 'image/png' });
    const updated = await saveCourse(
      {
        id: created.id,
        title: 'Soldadura Industrial Avanzada',
        category: 'metal-mecanica',
        price: '$1,800 MXN',
        shift: 'Vespertino',
        image: created.image,
        previousImage: created.image,
        status: 'active',
      },
      file2,
      deps
    );
    assert.notEqual(updated.image, created.image);
    const path2 = decodeURIComponent(updated.image.split('/o/')[1].split('?')[0]);
    const meta2 = await getMetadata(ref(storage, path2));
    assert.equal(meta2.fullPath, path2);
    await assert.rejects(() => getMetadata(ref(storage, path1)), /object-not-found/);

    // 3. Toggle active -> inactive y verificar que consulta pública (status == 'active') ya no lo incluye
    await updateCourseStatus(created.id, 'inactive', deps);
    const activeSnap = await getDocs(query(collection(db, 'courses'), where('status', '==', 'active')));
    assert.equal(activeSnap.docs.some((d) => d.id === created.id), false);

    await updateCourseStatus(created.id, 'active', deps);
    const activeSnap2 = await getDocs(query(collection(db, 'courses'), where('status', '==', 'active')));
    assert.equal(activeSnap2.docs.some((d) => d.id === created.id), true);

    // 4. Eliminar curso -> Firestore y archivo 2 en Storage deben quedar eliminados
    const delRes = await deleteCourse(created.id, updated.image, deps);
    assert.equal(delRes, true);
    const afterDelSnap = await getDoc(doc(db, 'courses', created.id));
    assert.equal(afterDelSnap.exists(), false);
    await assert.rejects(() => getMetadata(ref(storage, path2)), /object-not-found/);
  } finally {
    await deleteApp(app);
  }
});


import { getCoursesPage } from '../src/services/coursesService.js';
import {
  orderBy as fsOrderBy,
  startAfter as fsStartAfter,
  limit as fsLimit,
  documentId as fsDocumentId,
} from 'firebase/firestore';

test('G.4.3.2 — Paginación real en Firestore Emulator con >24 cursos activos y exclusión de inactive/draft', async () => {
  const app = initializeApp(
    {
      apiKey: 'fake-api-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
      storageBucket: `${PROJECT_ID}.appspot.com`,
    },
    `courses-pag-audit-${Date.now()}`
  );

  const auth = getAuth(app);
  const db = getFirestore(app);
  const [ah, ap] = AUTH_HOST.split(':');
  const [fh, fp] = FS_HOST.split(':');
  connectAuthEmulator(auth, `http://${ah}:${ap}`, { disableWarnings: true });
  connectFirestoreEmulator(db, fh, Number(fp));

  const createdIds = [];
  const createdActiveIds = [];
  try {
    const { email, password } = await createAdminAuthUser();
    await signInWithEmailAndPassword(auth, email, password);

    // Contar cursos activos preexistentes sin borrar datos ajenos a esta prueba
    const preExistingActiveSnap = await getDocs(
      query(collection(db, 'courses'), where('status', '==', 'active'))
    );
    const preExistingActiveCount = preExistingActiveSnap.size;

    // Crear 26 cursos activos + 1 inactive + 1 draft
    for (let i = 1; i <= 26; i += 1) {
      const refDoc = await addDoc(collection(db, 'courses'), {
        title: `Curso Paginado ${String(i).padStart(2, '0')}`,
        category: 'tecnologia',
        specialtyId: 'tecnologia-informatica',
        status: 'active',
        price: '$500 MXN',
      });
      createdIds.push(refDoc.id);
      createdActiveIds.push(refDoc.id);
    }
    const inactRef = await addDoc(collection(db, 'courses'), {
      title: 'Curso Inactivo Paginado',
      category: 'tecnologia',
      status: 'inactive',
      price: '$500 MXN',
    });
    const draftRef = await addDoc(collection(db, 'courses'), {
      title: 'Curso Borrador Paginado',
      category: 'tecnologia',
      status: 'draft',
      price: '$500 MXN',
    });
    createdIds.push(inactRef.id, draftRef.id);

    const deps = {
      firestoreDb: db,
      collectionFn: collection,
      queryFn: query,
      whereFn: where,
      orderByFn: fsOrderBy,
      startAfterFn: fsStartAfter,
      limitFn: fsLimit,
      documentIdFn: fsDocumentId,
      getDocsFn: getDocs,
    };

    const page1 = await getCoursesPage({ publicOnly: true, pageSize: 24 }, deps);
    assert.equal(page1.courses.length, 24);
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);

    const allReturned = [...page1.courses];
    let hasMore = page1.hasMore;
    let cursor = page1.nextCursor;
    let pageCount = 1;
    while (hasMore) {
      const nextPage = await getCoursesPage({ publicOnly: true, pageSize: 24, cursor }, deps);
      pageCount += 1;
      allReturned.push(...nextPage.courses);
      hasMore = nextPage.hasMore;
      cursor = nextPage.nextCursor;
      assert.ok(pageCount <= 20, 'La paginación no debe ciclar indefinidamente');
    }

    assert.ok(pageCount >= 2);
    assert.equal(allReturned.length, preExistingActiveCount + 26);

    const returnedIds = allReturned.map((c) => c.id);
    const returnedIdSet = new Set(returnedIds);
    assert.equal(returnedIdSet.size, preExistingActiveCount + 26);
    for (const activeId of createdActiveIds) {
      assert.equal(returnedIdSet.has(activeId), true);
    }
    assert.equal(returnedIdSet.has(inactRef.id), false);
    assert.equal(returnedIdSet.has(draftRef.id), false);
  } finally {
    for (const cid of createdIds) {
      await deleteDoc(doc(db, 'courses', cid)).catch(() => {});
    }
    await deleteApp(app);
  }
});
