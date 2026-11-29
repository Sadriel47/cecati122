import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import {
  validateEmulatorEnv,
  parseLocalEmulatorHost,
} from './bootstrap/validateEmulatorEnv.mjs';
import { INITIAL_CATEGORIES, INITIAL_SPECIALTIES } from '../src/data/catalogFixtures.js';

const require = createRequire(import.meta.url);
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const EXPECTED_CATEGORY_COUNT = 8;
const EXPECTED_CONFIRMED_SPECIALTY_COUNT = 7;

async function assertEmulatorReachable(url, label) {
  try {
    const res = await fetch(url);
    if (!res) {
      throw new Error('Sin respuesta');
    }
  } catch (err) {
    throw new Error(
      `❌ [FAIL-CLOSED] ${label} no está disponible en ${url}. Inicia Firebase Emulator Suite antes de migrar. Detalle: ${err?.message || err}`
    );
  }
}

export function validateSeedEmulatorEnvironment(env = process.env) {
  if (env.CF_PAGES_BRANCH && String(env.CF_PAGES_BRANCH).trim() !== '') {
    throw new Error('❌ [FAIL-CLOSED] CF_PAGES_BRANCH detectada; migración rechazada fuera de entorno local.');
  }
  if (env.VITE_CF_PAGES_BRANCH && String(env.VITE_CF_PAGES_BRANCH).trim() !== '') {
    throw new Error('❌ [FAIL-CLOSED] VITE_CF_PAGES_BRANCH detectada; migración rechazada fuera de entorno local.');
  }
  const base = validateEmulatorEnv(env);
  const storage = parseLocalEmulatorHost(
    env.FIREBASE_STORAGE_EMULATOR_HOST,
    'FIREBASE_STORAGE_EMULATOR_HOST'
  );
  return { ...base, storage };
}

export function selectApprovedInitialCatalog() {
  const categories = INITIAL_CATEGORIES.filter((c) => c.provisional !== true);
  const categoryIds = new Set(categories.map((c) => c.id));
  const specialties = INITIAL_SPECIALTIES.filter(
    (s) => s.provisional !== true && categoryIds.has(s.categoryId)
  );

  if (categories.length !== EXPECTED_CATEGORY_COUNT) {
    throw new Error(
      `❌ Catálogo aprobado inválido: se esperaban ${EXPECTED_CATEGORY_COUNT} categorías, encontradas ${categories.length}.`
    );
  }
  if (specialties.length !== EXPECTED_CONFIRMED_SPECIALTY_COUNT) {
    throw new Error(
      `❌ Catálogo aprobado inválido: se esperaban ${EXPECTED_CONFIRMED_SPECIALTY_COUNT} especialidades confirmadas, encontradas ${specialties.length}.`
    );
  }

  return { categories, specialties };
}

function stableCategoryFields(c) {
  return {
    id: c.id,
    slug: c.slug || c.id,
    name: c.name,
    icon: c.icon,
    order: Number(c.order),
    active: Boolean(c.active),
  };
}

function stableSpecialtyFields(s) {
  return {
    id: s.id,
    slug: s.slug || s.id,
    name: s.name,
    shortLabel: s.shortLabel || s.name,
    categoryId: s.categoryId,
    icon: s.icon,
    keywords: Array.isArray(s.keywords) ? s.keywords : [],
    order: Number(s.order),
    active: Boolean(s.active),
    provisional: Boolean(s.provisional),
  };
}

function areEqualJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Migra de forma idempotente las 8 categorías y 7 especialidades confirmadas
 * exclusivamente hacia Firestore Emulator.
 */
export async function seedConfirmedCatalogToEmulator({ env = process.env, dbOverride = null } = {}) {
  const validated = validateSeedEmulatorEnvironment(env);

  if (!dbOverride) {
    await assertEmulatorReachable(`http://${validated.auth.address}/`, 'Auth Emulator');
    await assertEmulatorReachable(`http://${validated.firestore.address}/`, 'Firestore Emulator');
    await assertEmulatorReachable(`http://${validated.storage.address}/`, 'Storage Emulator');
  }

  const { categories, specialties } = selectApprovedInitialCatalog();
  const appName = `seed-catalog-emulator-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const adminApp = dbOverride ? null : initializeApp({ projectId: validated.projectId }, appName);
  const db = dbOverride || getFirestore(adminApp);

  const report = {
    ok: true,
    projectId: validated.projectId,
    emulators: {
      auth: validated.auth.address,
      firestore: validated.firestore.address,
      storage: validated.storage.address,
    },
    categories: { created: [], existing: [], updated: [], rejected: [] },
    specialties: { created: [], existing: [], updated: [], rejected: [] },
  };

  try {
    for (const cat of categories) {
      const ref = db.collection('categories').doc(cat.id);
      const snap = await ref.get();
      const canonical = stableCategoryFields(cat);

      if (!snap.exists) {
        await ref.set({
          ...canonical,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        report.categories.created.push(cat.id);
      } else {
        const current = stableCategoryFields({ id: snap.id, ...snap.data() });
        if (areEqualJson(canonical, current)) {
          report.categories.existing.push(cat.id);
        } else {
          report.categories.rejected.push({
            id: cat.id,
            reason: 'El documento existente en Firestore difiere del catálogo base; no se sobrescribe automáticamente.',
          });
        }
      }
    }

    for (const spec of specialties) {
      const ref = db.collection('specialties').doc(spec.id);
      const snap = await ref.get();
      const canonical = stableSpecialtyFields(spec);

      if (!snap.exists) {
        await ref.set({
          ...canonical,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        report.specialties.created.push(spec.id);
      } else {
        const current = stableSpecialtyFields({ id: snap.id, ...snap.data() });
        if (areEqualJson(canonical, current)) {
          report.specialties.existing.push(spec.id);
        } else {
          report.specialties.rejected.push({
            id: spec.id,
            reason: 'El documento existente en Firestore difiere del catálogo base; no se sobrescribe automáticamente.',
          });
        }
      }
    }

    return report;
  } finally {
    if (adminApp) {
      await deleteApp(adminApp).catch(() => {});
    }
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  seedConfirmedCatalogToEmulator()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(err?.message || err);
      process.exit(1);
    });
}
