import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getAllPostsAdmin,
  savePost,
  togglePostStatus,
  clearPostsCache,
} from '../src/services/postsService.js';
import {
  getAllTestimonialsAdmin,
  toggleTestimonialStatus,
  clearTestimonialsCache,
} from '../src/services/testimonialsService.js';
import {
  getPreRegistrations,
  updateRegistrationStatus,
  clearRegistrationsCache,
} from '../src/services/registrationService.js';

function makeSnap(items) {
  const docs = items.map((item) => ({
    id: item.id,
    data: () => {
      const { id, ...rest } = item;
      return rest;
    },
  }));
  return {
    docs,
    forEach(cb) {
      docs.forEach(cb);
    },
  };
}

function resetAllAdminCaches() {
  clearPostsCache();
  clearTestimonialsCache();
  clearRegistrationsCache();
}

test('G.4.6.11: primera consulta, caché dentro del TTL (5 min), expiración tras TTL y concurrencia', async () => {
  resetAllAdminCaches();
  const realNow = Date.now;
  let fakeNow = 1_000_000;
  Date.now = () => fakeNow;

  try {
    let postsCalls = 0;
    let postsPayload = [{ id: 'p1', title: 'Post 1', publishedAt: '2026-10-01' }];

    const deps = {
      useCache: true,
      firestoreDb: {},
      collectionFn: () => ({}),
      getDocsFn: async () => {
        postsCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return makeSnap(postsPayload);
      },
    };

    // 1 + 4) Dos consultas concurrentes comparten 1 petición
    const [r1, r2] = await Promise.all([getAllPostsAdmin(deps), getAllPostsAdmin(deps)]);
    assert.equal(postsCalls, 1);
    assert.equal(r1.length, 1);
    assert.equal(r2.length, 1);

    // 2) Dentro de 5 minutos reutiliza caché
    fakeNow += 4 * 60 * 1000;
    const r3 = await getAllPostsAdmin(deps);
    assert.equal(postsCalls, 1);
    assert.equal(r3[0].title, 'Post 1');

    // 3 + 9) Expirado el TTL (>5 min), refleja cambios de otro administrador
    fakeNow += 2 * 60 * 1000;
    postsPayload = [
      { id: 'p1', title: 'Post 1', publishedAt: '2026-10-01' },
      { id: 'p2', title: 'Post de Otro Admin', publishedAt: '2026-10-02' },
    ];
    const r4 = await getAllPostsAdmin(deps);
    assert.equal(postsCalls, 2);
    assert.equal(r4.length, 2);
  } finally {
    Date.now = realNow;
    resetAllAdminCaches();
  }
});

test('G.4.6.11: forceRefresh ignora TTL, refleja cambios externos y no se deja sobrescribir por consulta lenta previa', async () => {
  resetAllAdminCaches();
  let calls = 0;
  let releaseSlow;
  const slowBarrier = new Promise((r) => { releaseSlow = r; });

  const baseDeps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
  };

  // Lanzar consulta inicial lenta
  const slowPromise = getAllTestimonialsAdmin({
    ...baseDeps,
    getDocsFn: async () => {
      calls += 1;
      await slowBarrier;
      return makeSnap([{ id: 't1', studentName: 'Viejo' }]);
    },
  });

  // Lanzar forceRefresh más rápido con datos nuevos de otro admin
  const forcedResult = await getAllTestimonialsAdmin({
    ...baseDeps,
    forceRefresh: true,
    getDocsFn: async () => {
      calls += 1;
      return makeSnap([{ id: 't1', studentName: 'Nuevo Otro Admin' }]);
    },
  });
  assert.equal(forcedResult[0].studentName, 'Nuevo Otro Admin');

  // Resolver la consulta lenta anterior: NO debe sobrescribir la caché más reciente
  releaseSlow();
  await slowPromise;

  const cachedAfter = await getAllTestimonialsAdmin({
    ...baseDeps,
    getDocsFn: async () => {
      calls += 1;
      return makeSnap([{ id: 't1', studentName: 'No deberia llamarse' }]);
    },
  });
  assert.equal(calls, 2);
  assert.equal(cachedAfter[0].studentName, 'Nuevo Otro Admin');

  resetAllAdminCaches();
});

test('G.4.6.11: error de Firestore no se cachea y permite reintento exitoso', async () => {
  resetAllAdminCaches();
  let calls = 0;

  const deps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    orderByFn: () => ({}),
    getDocsFn: async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('Red caída');
      }
      return makeSnap([{ id: 'r1', fullName: 'Ana' }]);
    },
  };

  await assert.rejects(getPreRegistrations(deps), /Red caída/);
  assert.equal(calls, 1);

  const retry = await getPreRegistrations(deps);
  assert.equal(calls, 2);
  assert.equal(retry[0].fullName, 'Ana');

  resetAllAdminCaches();
});

test('G.4.6.11: mutación exitosa invalida solo su colección; mutación fallida conserva caché', async () => {
  resetAllAdminCaches();
  let postsCalls = 0;
  let testCalls = 0;
  let regCalls = 0;

  const postsDeps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    getDocsFn: async () => { postsCalls += 1; return makeSnap([{ id: 'p1', title: 'P1' }]); },
  };
  const testDeps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    getDocsFn: async () => { testCalls += 1; return makeSnap([{ id: 't1', studentName: 'T1' }]); },
  };
  const regDeps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    orderByFn: () => ({}),
    getDocsFn: async () => { regCalls += 1; return makeSnap([{ id: 'r1', fullName: 'R1' }]); },
  };

  // Poblar las 3 cachés
  await Promise.all([getAllPostsAdmin(postsDeps), getAllTestimonialsAdmin(testDeps), getPreRegistrations(regDeps)]);
  assert.equal(postsCalls, 1);
  assert.equal(testCalls, 1);
  assert.equal(regCalls, 1);

  // Mutación fallida en posts NO invalida posts
  await assert.rejects(
    togglePostStatus('p1', 'published', {
      firestoreDb: {},
      docFn: () => ({}),
      updateDocFn: async () => { throw new Error('Write fail'); },
      serverTimestampFn: () => 'ts',
    }),
    /Write fail/
  );
  await getAllPostsAdmin(postsDeps);
  assert.equal(postsCalls, 1);

  // Mutación exitosa en posts invalida SOLO posts
  await togglePostStatus('p1', 'published', {
    firestoreDb: {},
    docFn: () => ({}),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
  });
  await Promise.all([getAllPostsAdmin(postsDeps), getAllTestimonialsAdmin(testDeps), getPreRegistrations(regDeps)]);
  assert.equal(postsCalls, 2);
  assert.equal(testCalls, 1);
  assert.equal(regCalls, 1);

  // Mutación exitosa en testimonios invalida SOLO testimonios
  await toggleTestimonialStatus('t1', 'published', {
    firestoreDb: {},
    docFn: () => ({}),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
  });
  await Promise.all([getAllPostsAdmin(postsDeps), getAllTestimonialsAdmin(testDeps), getPreRegistrations(regDeps)]);
  assert.equal(postsCalls, 2);
  assert.equal(testCalls, 2);
  assert.equal(regCalls, 1);

  // Mutación exitosa en solicitudes invalida SOLO solicitudes
  await updateRegistrationStatus('r1', 'CONTACTADO', {
    firestoreDb: {},
    docFn: () => ({}),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
  });
  await Promise.all([getAllPostsAdmin(postsDeps), getAllTestimonialsAdmin(testDeps), getPreRegistrations(regDeps)]);
  assert.equal(postsCalls, 2);
  assert.equal(testCalls, 2);
  assert.equal(regCalls, 2);

  resetAllAdminCaches();
});
