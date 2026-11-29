import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getCourses,
  getCoursesPage,
  clearCoursesCache,
  updateCourseStatus,
} from '../src/services/coursesService.js';
import {
  getPosts,
  getPostByIdOrSlug,
  clearPostsCache,
  togglePostStatus,
} from '../src/services/postsService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeSnapshot(docs) {
  const docList = docs.map((d) => ({
    id: d.id,
    data: () => {
      const { id, ...rest } = d;
      return rest;
    },
  }));
  return {
    docs: docList,
    empty: docList.length === 0,
    forEach(cb) {
      docList.forEach(cb);
    },
  };
}

test('F-01: config.js no importa firebase/storage estáticamente y storage.js es singleton dinámico', () => {
  const configSrc = fs.readFileSync(path.join(ROOT, 'src/firebase/config.js'), 'utf8');
  assert.equal(configSrc.includes('firebase/storage'), false);
  assert.equal(configSrc.includes('getStorage'), false);

  const storageSrc = fs.readFileSync(path.join(ROOT, 'src/firebase/storage.js'), 'utf8');
  assert.match(storageSrc, /await import\(['"]firebase\/storage['"]\)/);
  assert.match(storageSrc, /connectStorageEmulator/);
  assert.match(storageSrc, /storageContextPromise/);

  for (const svc of ['src/services/coursesService.js', 'src/services/postsService.js', 'src/services/testimonialsService.js']) {
    const content = fs.readFileSync(path.join(ROOT, svc), 'utf8');
    assert.equal(content.includes("from 'firebase/storage'"), false, `${svc} no debe importar firebase/storage estáticamente`);
    assert.match(content, /getFirebaseStorageContext/);
  }
});

test('F-06: getCourses <-> getCoursesPage comparten caché cuando hasMore=false y deduplican simultáneas', async () => {
  clearCoursesCache();
  let queryCount = 0;
  const sampleCourses = [
    { id: 'c1', title: 'Curso 1', status: 'active' },
    { id: 'c2', title: 'Curso 2', status: 'active' },
  ];

  const deps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    whereFn: () => ({}),
    orderByFn: () => ({}),
    startAfterFn: () => ({}),
    limitFn: () => ({}),
    documentIdFn: () => '__name__',
    getDocsFn: async () => {
      queryCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return makeSnapshot(sampleCourses);
    },
  };

  // 1) Home carga todos y Cursos deriva primera página sin consulta extra
  const homeCourses = await getCourses('todos', true, deps);
  assert.equal(homeCourses.length, 2);
  assert.equal(queryCount, 1);

  const cursosPage = await getCoursesPage({ category: 'todos', publicOnly: true, pageSize: 24 }, deps);
  assert.equal(cursosPage.courses.length, 2);
  assert.equal(cursosPage.hasMore, false);
  assert.equal(queryCount, 1);

  // 2) Mutación invalida ambas cachés
  await updateCourseStatus('c1', 'inactive', {
    firestoreDb: {},
    docFn: () => ({}),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
  });

  // 3) Orden inverso: Cursos carga primero (< 24 => hasMore=false) y Home reutiliza sin consulta extra
  const cursosPage2 = await getCoursesPage({ category: 'todos', publicOnly: true, pageSize: 24 }, deps);
  assert.equal(cursosPage2.hasMore, false);
  assert.equal(queryCount, 2);

  const homeCourses2 = await getCourses('todos', true, deps);
  assert.equal(homeCourses2.length, 2);
  assert.equal(queryCount, 2);

  // 4) Deduplicación concurrente desde ambos consumidores
  clearCoursesCache();
  const [cA, cB, pA] = await Promise.all([
    getCourses('todos', true, deps),
    getCourses('todos', true, deps),
    getCoursesPage({ category: 'todos', publicOnly: true, pageSize: 24 }, deps),
  ]);
  assert.equal(queryCount, 3);
  assert.equal(cA.length, 2);
  assert.equal(cB.length, 2);
  assert.equal(pA.courses.length, 2);

  clearCoursesCache();
});

test('F-06: primera página incompleta (> 24 cursos, hasMore=true) NO se reutiliza como catálogo completo', async () => {
  clearCoursesCache();
  let queryCount = 0;
  const manyCourses = Array.from({ length: 25 }, (_, i) => ({
    id: `c-${String(i + 1).padStart(2, '0')}`,
    title: `Curso ${i + 1}`,
    status: 'active',
  }));

  const deps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    queryFn: () => ({}),
    whereFn: () => ({}),
    orderByFn: () => ({}),
    startAfterFn: () => ({}),
    limitFn: () => ({}),
    documentIdFn: () => '__name__',
    getDocsFn: async () => {
      queryCount += 1;
      if (queryCount === 1) {
        // pageSize=24 solicita limit(25)
        return makeSnapshot(manyCourses);
      }
      return makeSnapshot([...manyCourses, { id: 'c-26', title: 'Curso 26', status: 'active' }]);
    },
  };

  const page1 = await getCoursesPage({ category: 'todos', publicOnly: true, pageSize: 24 }, deps);
  assert.equal(page1.courses.length, 24);
  assert.equal(page1.hasMore, true);
  assert.equal(queryCount, 1);

  const fullList = await getCourses('todos', true, deps);
  assert.equal(fullList.length, 26);
  assert.equal(queryCount, 2);

  clearCoursesCache();
});

test('F-05: getPostByIdOrSlug resuelve desde postsCache vigente, excluye borradores, deduplica y no cachea negativos', async () => {
  clearPostsCache();
  let listQueries = 0;
  let docGets = 0;
  let slugQueries = 0;

  const publishedPost = { id: 'p1', slug: 'mi-noticia', title: 'Noticia 1', status: 'published', publishedAt: '2026-10-01' };
  const draftPost = { id: 'p2', slug: 'borrador', title: 'Borrador', status: 'draft' };

  const deps = {
    useCache: true,
    firestoreDb: {},
    collectionFn: () => ({}),
    docFn: (_, __, id) => ({ id }),
    queryFn: (_, ...args) => ({ args }),
    whereFn: (field, op, val) => ({ field, op, val }),
    limitFn: () => ({}),
    getDocsFn: async (q) => {
      // Distinguir getPosts vs slugQuery
      if (q?.args?.some((a) => a.field === 'slug')) {
        slugQueries += 1;
        const slugArg = q.args.find((a) => a.field === 'slug')?.val;
        if (slugArg === 'borrador' && !q.args.some((a) => a.field === 'status')) {
          return makeSnapshot([draftPost]);
        }
        return makeSnapshot([]);
      }
      listQueries += 1;
      return makeSnapshot([publishedPost]);
    },
    getDocFn: async (ref) => {
      docGets += 1;
      if (ref.id === 'p2') {
        return { exists: () => true, id: 'p2', data: () => draftPost };
      }
      return { exists: () => false };
    },
  };

  // Poblar caché pública con getPosts
  const posts = await getPosts('Todas', deps);
  assert.equal(posts.length, 1);
  assert.equal(listQueries, 1);

  // Resolver por slug y por ID desde caché: 0 consultas Firestore
  const bySlug = await getPostByIdOrSlug('mi-noticia', { includeDrafts: false }, deps);
  const byId = await getPostByIdOrSlug('p1', { includeDrafts: false }, deps);
  assert.equal(bySlug.id, 'p1');
  assert.equal(byId.slug, 'mi-noticia');
  assert.equal(docGets, 0);
  assert.equal(slugQueries, 0);

  // includeDrafts=true NO usa caché pública y resuelve borrador
  const draft = await getPostByIdOrSlug('p2', { includeDrafts: true }, deps);
  assert.equal(draft.status, 'draft');
  assert.equal(docGets, 1);

  // Slug inexistente: deduplicado en llamadas simultáneas y NO queda cacheado indefinidamente
  const [miss1, miss2] = await Promise.all([
    getPostByIdOrSlug('no-existe', { includeDrafts: false }, deps),
    getPostByIdOrSlug('no-existe', { includeDrafts: false }, deps),
  ]);
  assert.equal(miss1, null);
  assert.equal(miss2, null);
  assert.equal(docGets, 2);
  assert.equal(slugQueries, 1);

  // Nueva consulta por slug inexistente vuelve a verificar (no cachea negativo)
  const miss3 = await getPostByIdOrSlug('no-existe', { includeDrafts: false }, deps);
  assert.equal(miss3, null);
  assert.equal(docGets, 3);
  assert.equal(slugQueries, 2);

  // Invalidación tras togglePostStatus
  await togglePostStatus('p1', 'published', {
    firestoreDb: {},
    docFn: () => ({}),
    updateDocFn: async () => {},
    serverTimestampFn: () => 'ts',
  });
  await getPosts('Todas', deps);
  assert.equal(listQueries, 2);

  clearPostsCache();
});

test('Subfase 4: useCourses actualiza estado local tras updateCourseStatus y no re-descarga tras toggle', () => {
  const hookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useCourses.js'), 'utf8');
  const toggleFnMatch = hookSrc.match(/const handleToggleCourseStatus[\s\S]*?finally\s*\{/);
  assert.ok(toggleFnMatch);
  assert.match(toggleFnMatch[0], /await updateCourseStatus\(course\.id,\s*nextStatus\)/);
  assert.match(toggleFnMatch[0], /setCourses\(/);
  assert.equal(toggleFnMatch[0].includes('fetchCourses'), false);
});
