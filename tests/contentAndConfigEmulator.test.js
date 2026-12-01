import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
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
import { savePost, togglePostStatus, deletePost } from '../src/services/postsService.js';
import { saveTestimonial, deleteTestimonial } from '../src/services/testimonialsService.js';
import { getSiteConfigState, saveSiteConfig, EMPTY_SITE_CONFIG } from '../src/services/siteConfigService.js';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9379';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8360';
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9479';
const PROJECT_ID = 'cecati122-c7cfb';

async function createAdminUser() {
  const email = `content-audit-${Date.now()}@cecati122.local`;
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

test('G.4.4.1 — Integración aislada de Noticias, Testimonios y Configuración en Auth + Firestore + Storage Emulators', async () => {
  const app = initializeApp(
    {
      apiKey: 'fake-api-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
      storageBucket: `${PROJECT_ID}.appspot.com`,
    },
    `content-audit-${Date.now()}`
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
    const { email, password } = await createAdminUser();
    await signInWithEmailAndPassword(auth, email, password);

    const commonDeps = {
      firestoreDb: db,
      storageInstance: storage,
      collectionFn: collection,
      docFn: doc,
      getDocFn: getDoc,
      getDocsFn: getDocs,
      queryFn: query,
      whereFn: where,
      addDocFn: addDoc,
      setDocFn: setDoc,
      updateDocFn: updateDoc,
      deleteDocFn: deleteDoc,
      serverTimestampFn: serverTimestamp,
      refFn: ref,
      uploadBytesFn: uploadBytes,
      getDownloadURLFn: getDownloadURL,
      deleteObjectFn: deleteObject,
      compressFn: async (f) => f,
    };

    // 1. Noticias: crear, conservar slug al editar título, reemplazar imagen sin huérfano, toggle y eliminar
    const img1 = new File([new Uint8Array([1, 2, 3])], 'n1.jpg', { type: 'image/jpeg' });
    const createdPost = await savePost(
      { title: 'Aviso Trimestral', status: 'published' },
      img1,
      commonDeps
    );
    assert.equal(createdPost.slug, 'aviso-trimestral');
    const postPath1 = decodeURIComponent(createdPost.featuredImage.split('/o/')[1].split('?')[0]);
    await getMetadata(ref(storage, postPath1));

    const img2 = new File([new Uint8Array([4, 5, 6])], 'n2.png', { type: 'image/png' });
    const editedPost = await savePost(
      {
        id: createdPost.id,
        title: 'Aviso Trimestral Modificado',
        featuredImage: createdPost.featuredImage,
        previousImage: createdPost.featuredImage,
        status: 'published',
      },
      img2,
      commonDeps
    );
    assert.equal(editedPost.slug, 'aviso-trimestral');
    const postPath2 = decodeURIComponent(editedPost.featuredImage.split('/o/')[1].split('?')[0]);
    assert.notEqual(postPath1, postPath2);
    assert.match(postPath1, new RegExp(`^posts/${createdPost.id}_cover_a_`));
    assert.match(postPath2, new RegExp(`^posts/${createdPost.id}_cover_b_`));
    // Fase 7.2.3.5.2: la imagen anterior se conserva tras actualización exitosa
    await getMetadata(ref(storage, postPath1));

    const nextStatus = await togglePostStatus(createdPost.id, 'published', commonDeps);
    assert.equal(nextStatus, 'draft');

    await deletePost(createdPost.id, editedPost.featuredImage, commonDeps);
    await assert.rejects(() => getMetadata(ref(storage, postPath2)), /object-not-found/);

    // 2. Testimonios: crear, reemplazar avatar sin huérfano y eliminar
    const av1 = new File([new Uint8Array([7, 8])], 'a1.jpg', { type: 'image/jpeg' });
    const createdT = await saveTestimonial(
      { studentName: 'Ana Prueba', roleOrCourse: 'Inglés', comment: 'Muy bueno' },
      av1,
      commonDeps
    );
    const avPath1 = decodeURIComponent(createdT.avatar.split('/o/')[1].split('?')[0]);
    await getMetadata(ref(storage, avPath1));

    const av2 = new File([new Uint8Array([9, 10])], 'a2.webp', { type: 'image/webp' });
    const editedT = await saveTestimonial(
      {
        id: createdT.id,
        studentName: 'Ana Prueba',
        avatar: createdT.avatar,
        previousAvatar: createdT.avatar,
      },
      av2,
      commonDeps
    );
    const avPath2 = decodeURIComponent(editedT.avatar.split('/o/')[1].split('?')[0]);
    assert.notEqual(avPath1, avPath2);
    assert.match(avPath1, new RegExp(`^testimonials/${createdT.id}_cover_a_`));
    assert.match(avPath2, new RegExp(`^testimonials/${createdT.id}_cover_b_`));
    // Fase 7.2.3.5.3: el avatar anterior se conserva tras actualización exitosa
    await getMetadata(ref(storage, avPath1));
    await deleteTestimonial(createdT.id, editedT.avatar, commonDeps);
    await assert.rejects(() => getMetadata(ref(storage, avPath2)), /object-not-found/);

    // 3. Configuración: documento inicialmente ausente -> crear con 13 campos y CLABE válida
    const beforeState = await getSiteConfigState({ firestoreDb: db, docFn: doc, getDocFn: getDoc });
    assert.equal(beforeState.status, 'missing');

    await saveSiteConfig(
      {
        ...EMPTY_SITE_CONFIG,
        whatsapp: '4420001122',
        facebook: 'https://facebook.com/cecati122',
        bankName: 'Banco Demo',
        bankAccountHolder: 'CECATI 122',
        bankAccountNumber: '1234567890',
        bankClabe: '012345678901234567',
      },
      commonDeps
    );
    const afterState = await getSiteConfigState({ firestoreDb: db, docFn: doc, getDocFn: getDoc });
    assert.equal(afterState.status, 'exists');
    assert.equal(afterState.config.bankClabe, '012345678901234567');
  } finally {
    await deleteApp(app);
  }
});
