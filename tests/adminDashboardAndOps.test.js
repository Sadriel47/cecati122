import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseNumericCoursePrice } from '../src/utils/coursePriceUtils.js';
import { computeCourseAdminStats } from '../src/utils/adminMetricsUtils.js';
import {
  calculateStorageUsageFromData,
  calculateStorageUsage,
  isFirebaseStorageMedia,
} from '../src/services/storageUsageService.js';
import { purgePreRegistrations } from '../src/services/registrationService.js';
import {
  applySavedEntityToList,
  applySavedPostToList,
  applyToggledStatusToList,
  applyDeletedEntityFromList,
} from '../src/utils/adminMutationState.js';

const ROOT = process.cwd();

test('parseNumericCoursePrice parses integer, decimal, and formatted MXN strings accurately', () => {
  assert.equal(parseNumericCoursePrice(1500.5), 1500.5);
  assert.equal(parseNumericCoursePrice('$1,500.50'), 1500.5);
  assert.equal(parseNumericCoursePrice('1200.75 MXN'), 1200.75);
  assert.equal(parseNumericCoursePrice(0), 0);
  assert.equal(parseNumericCoursePrice('0'), 0);
  assert.equal(parseNumericCoursePrice(''), null);
  assert.equal(parseNumericCoursePrice('Gratis'), null);
  assert.equal(parseNumericCoursePrice(-100), null);
  assert.equal(parseNumericCoursePrice('-50'), null);
});

test('computeCourseAdminStats counts active/inactive/draft strictly and computes decimal avgCost', () => {
  const courses = [
    { id: 'c1', status: 'active', shift: 'Matutino', price: '$1,500.50' },
    { id: 'c2', status: 'active', shift: 'Vespertino', price: '1000.50 MXN' },
    { id: 'c3', status: 'inactive', shift: 'Matutino', price: '2000' },
    { id: 'c4', status: 'draft', shift: 'Sabatino', price: '' },
    { id: 'c5', shift: 'Matutino', price: 'Por definir' }, // sin status: NO debe contarse como active
  ];

  const stats = computeCourseAdminStats(courses);
  assert.equal(stats.activeCoursesCount, 2);
  assert.equal(stats.totalCourses, 2);
  assert.equal(stats.inactiveCoursesCount, 1);
  assert.equal(stats.draftCoursesCount, 1);
  assert.equal(stats.totalCoursesCount, 5);
  assert.equal(stats.morningShiftsCount, 3);
  // (1500.5 + 1000.5 + 2000) / 3 = 1500.3333... -> 1500.33
  assert.equal(stats.avgCost, 1500.33);
  assert.equal(stats.pricedCoursesCount, 3);
});

test('computeCourseAdminStats handles empty course collections without NaN or division by zero', () => {
  const stats = computeCourseAdminStats([]);
  assert.equal(stats.totalCourses, 0);
  assert.equal(stats.activeCoursesCount, 0);
  assert.equal(stats.inactiveCoursesCount, 0);
  assert.equal(stats.draftCoursesCount, 0);
  assert.equal(stats.totalCoursesCount, 0);
  assert.equal(stats.morningShiftsCount, 0);
  assert.equal(stats.avgCost, 0);
});

test('calculateStorageUsageFromData computes local estimates without Firestore queries and marks environment', async () => {
  const preloaded = {
    courses: [
      { id: 'c1', image: 'https://firebasestorage.googleapis.com/v0/b/x/o/courses%2Fa.webp' },
      { id: 'c2', image: 'courses/b.webp' },
    ],
    posts: [
      { id: 'p1', image: 'https://storage.googleapis.com/bucket/posts/p1.webp' },
    ],
    registrations: [{ id: 'r1', fullName: 'Ana' }],
    testimonials: [{ id: 't1', avatar: 'testimonials/t1.webp' }],
  };

  assert.equal(isFirebaseStorageMedia('https://firebasestorage.app/x.webp'), true);
  assert.equal(isFirebaseStorageMedia('/images/local.png'), false);

  const emuInfo = calculateStorageUsageFromData(preloaded, { isEmulator: true });
  assert.equal(emuInfo.isEstimate, true);
  assert.equal(emuInfo.environment, 'emulator');
  assert.equal(emuInfo.environmentLabel, 'Emulador Local');
  assert.equal(emuInfo.storage.imageCount, 4);
  assert.equal(emuInfo.firestore.counts.totalDocs, 5);
  assert.equal(emuInfo.plan.telemetryAvailable, false);
  assert.match(emuInfo.plan.dailyReads, /No disponible/);

  const prodInfo = calculateStorageUsageFromData(preloaded, { isEmulator: false });
  assert.equal(prodInfo.environment, 'production');
  assert.equal(prodInfo.environmentLabel, 'Firebase Producción');

  const reused = await calculateStorageUsage(preloaded);
  assert.equal(reused.firestore.counts.totalDocs, 5);
  assert.equal(reused.storage.imageCount, 4);
});

test('purgePreRegistrations handles 1 ID, multiple deduplicated IDs, and >400 batch chunking', async () => {
  const committedBatches = [];
  const createDeps = () => ({
    firestoreDb: { __db: true },
    docFn: (_db, col, id) => ({ col, id }),
    writeBatchFn: () => {
      const ops = [];
      return {
        delete: (ref) => ops.push(ref),
        commit: async () => {
          committedBatches.push(ops);
        },
      };
    },
  });

  // 1 ID
  const one = await purgePreRegistrations(['reg-1'], createDeps());
  assert.deepEqual(one, {
    status: 'complete',
    deletedIds: ['reg-1'],
    failedIds: [],
    count: 1,
    requestedCount: 1,
  });
  assert.equal(committedBatches.length, 1);
  assert.equal(committedBatches[0].length, 1);

  // Deduplication
  committedBatches.length = 0;
  const dup = await purgePreRegistrations(['reg-1', 'reg-2', 'reg-1'], createDeps());
  assert.deepEqual(dup, {
    status: 'complete',
    deletedIds: ['reg-1', 'reg-2'],
    failedIds: [],
    count: 2,
    requestedCount: 2,
  });
  assert.equal(committedBatches.length, 1);
  assert.equal(committedBatches[0].length, 2);

  // > 400 IDs (850 -> 400 + 400 + 50)
  committedBatches.length = 0;
  const manyIds = Array.from({ length: 850 }, (_, idx) => `reg-${idx + 1}`);
  const many = await purgePreRegistrations(manyIds, createDeps());
  assert.equal(many.status, 'complete');
  assert.equal(many.count, 850);
  assert.equal(many.requestedCount, 850);
  assert.deepEqual(many.failedIds, []);
  assert.deepEqual(
    committedBatches.map((b) => b.length),
    [400, 400, 50]
  );
});

test('purgePreRegistrations reports partial vs first-batch failure accurately', async () => {
  const ids = Array.from({ length: 450 }, (_, idx) => `reg-${idx + 1}`);

  // Fallo en el primer lote -> 0 eliminados confirmados
  await assert.rejects(
    () =>
      purgePreRegistrations(ids, {
        firestoreDb: {},
        docFn: (_db, col, id) => ({ col, id }),
        writeBatchFn: () => ({
          delete: () => {},
          commit: async () => {
            const err = new Error('Unavailable');
            err.code = 'unavailable';
            throw err;
          },
        }),
      }),
    (err) => {
      assert.equal(err.partialPurge, false);
      assert.deepEqual(err.deletedIds, []);
      assert.equal(err.failedIds.length, 450);
      return true;
    }
  );

  // Fallo en el segundo lote -> los 400 del primer lote quedan confirmados en deletedIds
  let batchIndex = 0;
  await assert.rejects(
    () =>
      purgePreRegistrations(ids, {
        firestoreDb: {},
        docFn: (_db, col, id) => ({ col, id }),
        writeBatchFn: () => ({
          delete: () => {},
          commit: async () => {
            batchIndex += 1;
            if (batchIndex === 2) {
              const err = new Error('Deadline exceeded');
              err.code = 'deadline-exceeded';
              throw err;
            }
          },
        }),
      }),
    (err) => {
      assert.equal(err.partialPurge, true);
      assert.equal(err.deletedCount, 400);
      assert.equal(err.deletedIds.length, 400);
      assert.equal(err.deletedIds[0], 'reg-1');
      assert.equal(err.deletedIds[399], 'reg-400');
      assert.equal(err.failedIds.length, 50);
      assert.equal(err.failedIds[0], 'reg-401');
      return true;
    }
  );
});

test('purgePreRegistrations validates IDs and propagates controlled Firebase errors', async () => {
  await assert.rejects(() => purgePreRegistrations([]), /lista no vacía/i);
  await assert.rejects(() => purgePreRegistrations(['ok', '']), /identificador.*inválido/i);
  await assert.rejects(() => purgePreRegistrations([123]), /identificador.*inválido/i);

  await assert.rejects(
    () =>
      purgePreRegistrations(['reg-1'], {
        firestoreDb: {},
        docFn: (_db, col, id) => ({ col, id }),
        writeBatchFn: () => ({
          delete: () => {},
          commit: async () => {
            const err = new Error('Denied');
            err.code = 'permission-denied';
            throw err;
          },
        }),
      }),
    /permisos/i
  );
});

test('adminMutationState helpers update News/Testimonials/Registrations locally after confirmed writes', () => {
  const sentinel = { _methodName: 'serverTimestamp' };

  // Create
  const created = applySavedEntityToList(
    [{ id: 'p1', title: 'Old', status: 'published', createdAt: '2026-01-01' }],
    { id: 'p2', title: 'New', status: 'draft', createdAt: sentinel, updatedAt: sentinel, storageCleanupWarning: 'warn' }
  );
  assert.equal(created.length, 2);
  assert.equal(created[0].id, 'p2');
  assert.equal(typeof created[0].createdAt, 'string');
  assert.equal('storageCleanupWarning' in created[0], false);

  // Edit
  const edited = applySavedEntityToList(
    created,
    { id: 'p1', title: 'Old Updated', status: 'published', updatedAt: sentinel },
    created[1]
  );
  assert.equal(edited.length, 2);
  assert.equal(edited[1].title, 'Old Updated');
  assert.equal(edited[1].createdAt, '2026-01-01');

  // Toggle status
  const toggled = applyToggledStatusToList(edited, 'p2', 'published');
  assert.equal(toggled.find((x) => x.id === 'p2').status, 'published');
  assert.equal(toggled.find((x) => x.id === 'p1').status, 'published');

  // Delete
  const deleted = applyDeletedEntityFromList(toggled, 'p1');
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].id, 'p2');
});

test('structural regression checks: no direct Firestore in PreregistrationCleanup, no mount duplicate reads, no mutation refetches', () => {
  const cleanupSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/PreregistrationCleanup.jsx'), 'utf8');
  assert.equal(cleanupSrc.includes('firebase/firestore'), false);
  assert.equal(cleanupSrc.includes('writeBatch('), false);
  assert.equal(cleanupSrc.includes('purgePreRegistrations'), true);

  const adminDataSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useAdminData.js'), 'utf8');
  assert.equal(adminDataSrc.includes('fetchStorageInfo()'), false);

  const coursesHookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useCourses.js'), 'utf8');
  assert.equal(/fetchCourses[\s\S]*onCourseMutated/.test(coursesHookSrc), false);

  const newsHookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/admin/useAdminNews.js'), 'utf8');
  assert.equal(/handleSavePost[\s\S]*fetchPosts\(\)/.test(newsHookSrc), false);
  assert.equal(/handleTogglePostStatus[\s\S]*fetchPosts\(\)/.test(newsHookSrc), false);

  const testimonialsHookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/admin/useAdminTestimonials.js'), 'utf8');
  assert.equal(/handleSaveTestimonial[\s\S]*fetchTestimonials\(\)/.test(testimonialsHookSrc), false);
  assert.equal(/handleToggleTestimonialStatus[\s\S]*fetchTestimonials\(\)/.test(testimonialsHookSrc), false);

  const regsHookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/admin/useAdminRegistrations.js'), 'utf8');
  assert.equal(/handleRegistrationStatusChange[\s\S]*fetchRegistrations\(\)/.test(regsHookSrc), false);
});

test('calculateStorageUsageFromData counts featuredImage, preserves image fallback, avoids double-count, and tracks partial states', () => {
  // featuredImage, fallback image, y prevención de doble conteo cuando ambos campos están presentes
  const mediaInfo = calculateStorageUsageFromData({
    courses: [],
    posts: [
      { id: 'p1', featuredImage: 'https://firebasestorage.googleapis.com/v0/b/x/o/posts%2F1.webp' },
      { id: 'p2', image: 'posts/legacy-2.webp' },
      {
        id: 'p3',
        featuredImage: 'https://firebasestorage.googleapis.com/v0/b/x/o/posts%2F3.webp',
        image: 'https://firebasestorage.googleapis.com/v0/b/x/o/posts%2F3.webp',
      },
    ],
    registrations: [],
    testimonials: [],
  });
  assert.equal(mediaInfo.storage.imageCount, 3);
  assert.equal(mediaInfo.isComplete, true);
  assert.equal(mediaInfo.isPartial, false);

  // Colecciones cargando -> parcial
  const loadingInfo = calculateStorageUsageFromData(
    { courses: [], posts: [], registrations: [], testimonials: [] },
    {
      collectionStates: {
        courses: { loading: true, error: null },
        posts: { loading: false, error: null },
        registrations: { loading: false, error: null },
        testimonials: { loading: false, error: null },
      },
    }
  );
  assert.equal(loadingInfo.isLoading, true);
  assert.equal(loadingInfo.isPartial, true);
  assert.equal(loadingInfo.isComplete, false);
  assert.deepEqual(loadingInfo.loadingCollections, ['courses']);

  // Colecciones con error -> parcial
  const errorInfo = calculateStorageUsageFromData(
    { courses: [], posts: [], registrations: [], testimonials: [] },
    {
      collectionStates: {
        courses: { loading: false, error: null },
        posts: { loading: false, error: 'Error de red' },
        registrations: { loading: false, error: null },
        testimonials: { loading: false, error: null },
      },
    }
  );
  assert.equal(errorInfo.hasErrors, true);
  assert.equal(errorInfo.isPartial, true);
  assert.equal(errorInfo.isComplete, false);
  assert.deepEqual(errorInfo.errorCollections, ['posts']);

  // Colecciones completas y vacías -> completo con 0 docs
  const emptyComplete = calculateStorageUsageFromData(
    { courses: [], posts: [], registrations: [], testimonials: [] },
    {
      collectionStates: {
        courses: { loading: false, error: null },
        posts: { loading: false, error: null },
        registrations: { loading: false, error: null },
        testimonials: { loading: false, error: null },
      },
    }
  );
  assert.equal(emptyComplete.isComplete, true);
  assert.equal(emptyComplete.isPartial, false);
  assert.equal(emptyComplete.firestore.counts.totalDocs, 0);
});

test('applySavedPostToList sorts by pinned and publishedAt descending including retroactive and invalid dates', () => {
  const initial = [
    { id: 'p-new', title: 'Reciente', publishedAt: '2026-11-20', pinned: false },
    { id: 'p-old', title: 'Antigua', publishedAt: '2026-10-01', pinned: false },
    { id: 'p-pinned', title: 'Fijada', publishedAt: '2026-09-01', pinned: true },
  ];

  // Noticia con fecha retroactiva intermedia debe ubicarse entre 2026-11-20 y 2026-10-01 (y después de pinned)
  const withRetro = applySavedPostToList(initial, {
    id: 'p-retro',
    title: 'Retroactiva',
    publishedAt: '2026-11-01',
    pinned: false,
  });
  assert.deepEqual(
    withRetro.map((p) => p.id),
    ['p-pinned', 'p-new', 'p-retro', 'p-old']
  );

  // Noticia con fecha ausente o inválida va al final determinísticamente
  const withInvalid = applySavedPostToList(withRetro, {
    id: 'p-invalid',
    title: 'Sin fecha válida',
    publishedAt: 'fecha-invalida',
    pinned: false,
  });
  assert.equal(withInvalid[withInvalid.length - 1].id, 'p-invalid');
});
