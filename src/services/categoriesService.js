import {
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
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { getLocalCatalogAdapter } from './catalogLocalAdapter.js';
import { normalizeText } from '../utils/searchUtils.js';
import {
  validateCategoryData,
  validateReorderIds,
  sortCatalogItems,
  getLegacyKeysForCategory,
} from '../utils/catalogUtils.js';

const CATEGORIES_COLLECTION = 'categories';
const SPECIALTIES_COLLECTION = 'specialties';
const COURSES_COLLECTION = 'courses';
const CACHE_TTL_MS = 12 * 60 * 1000;

let cacheByAdapter = new WeakMap();

function getAdapterCache(adapter) {
  let entry = cacheByAdapter.get(adapter);
  if (!entry) {
    entry = { data: {}, timestamps: {} };
    cacheByAdapter.set(adapter, entry);
  }
  return entry;
}

export function clearCategoriesCache(adapter = null) {
  if (adapter) {
    cacheByAdapter.delete(adapter);
    return;
  }
  cacheByAdapter = new WeakMap();
}

/**
 * Crea explícitamente el adaptador remoto de Firestore (nunca usado por defecto).
 */
export function createFirestoreCategoriesAdapter() {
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

/**
 * Obtiene todas las categorías ordenadas por `order` ascendente.
 * Por defecto usa el adaptador local en memoria compartido.
 * @param {boolean} [activeOnly=false]
 * @param {Object} [adapter]
 * @returns {Promise<Array<Object>>}
 */
export async function getCategories(activeOnly = false, adapter = getLocalCatalogAdapter()) {
  const cache = getAdapterCache(adapter);
  const cacheKey = `all_${Boolean(activeOnly)}`;
  const now = Date.now();

  if (
    cache.data[cacheKey] &&
    cache.timestamps[cacheKey] &&
    now - cache.timestamps[cacheKey] < CACHE_TTL_MS
  ) {
    return cache.data[cacheKey];
  }

  const colRef = adapter.collection(adapter.db, CATEGORIES_COLLECTION);
  const q = activeOnly
    ? adapter.query(colRef, adapter.where('active', '==', true))
    : colRef;

  const snap = await adapter.getDocs(q);
  const list = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    list.push({
      id: docSnap.id,
      slug: data.slug || docSnap.id,
      ...data,
    });
  });

  const sorted = sortCatalogItems(list);
  cache.data[cacheKey] = sorted;
  cache.timestamps[cacheKey] = now;
  return sorted;
}

export async function getActiveCategories(adapter = getLocalCatalogAdapter()) {
  return getCategories(true, adapter);
}

export async function getCategoryById(id, adapter = getLocalCatalogAdapter()) {
  if (!id || typeof id !== 'string') return null;
  const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, id.trim());
  const docSnap = await adapter.getDoc(docRef);
  if (!docSnap.exists()) return null;
  const data = docSnap.data();
  return {
    id: docSnap.id,
    slug: data.slug || docSnap.id,
    ...data,
  };
}

async function ensureUniqueCategoryName(name, excludeId = null, adapter) {
  const targetNorm = normalizeText(name);
  if (!targetNorm) {
    throw new Error('El nombre de la categoría no puede estar vacío.');
  }

  const snap = await adapter.getDocs(adapter.collection(adapter.db, CATEGORIES_COLLECTION));
  let duplicateFound = false;
  snap.forEach((docSnap) => {
    if (excludeId && docSnap.id === excludeId) return;
    const existingNorm = normalizeText(docSnap.data()?.name);
    if (existingNorm === targetNorm) {
      duplicateFound = true;
    }
  });

  if (duplicateFound) {
    throw new Error(`Ya existe una categoría con el nombre "${name.trim()}".`);
  }
}

export async function createCategory(categoryData, adapter = getLocalCatalogAdapter()) {
  const { isValid, errors, normalized } = validateCategoryData(categoryData, true);
  if (!isValid) {
    throw new Error(errors[0]);
  }

  const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, normalized.id);
  const existing = await adapter.getDoc(docRef);
  if (existing.exists()) {
    throw new Error(`Ya existe una categoría con el identificador "${normalized.id}".`);
  }

  await ensureUniqueCategoryName(normalized.name, null, adapter);

  const payload = {
    id: normalized.id,
    slug: normalized.slug,
    name: normalized.name,
    icon: normalized.icon,
    order: normalized.order,
    active: normalized.active,
    createdAt: adapter.serverTimestamp(),
    updatedAt: adapter.serverTimestamp(),
  };

  await adapter.setDoc(docRef, payload);
  clearCategoriesCache(adapter);
  return payload;
}

export async function updateCategory(id, categoryData, adapter = getLocalCatalogAdapter()) {
  if (!id || typeof id !== 'string') {
    throw new Error('Se requiere el identificador de la categoría.');
  }

  const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, id);
  const existing = await adapter.getDoc(docRef);
  if (!existing.exists()) {
    throw new Error(`La categoría "${id}" no existe.`);
  }

  const existingData = existing.data();
  if (
    (categoryData.id && categoryData.id !== id) ||
    (categoryData.slug && categoryData.slug !== (existingData.slug || id))
  ) {
    throw new Error('El identificador y el slug de una categoría son inmutables.');
  }

  const mergedInput = {
    ...existingData,
    ...categoryData,
    id,
    slug: existingData.slug || id,
  };

  const { isValid, errors, normalized } = validateCategoryData(mergedInput, false);
  if (!isValid) {
    throw new Error(errors[0]);
  }

  await ensureUniqueCategoryName(normalized.name, id, adapter);

  const payload = {
    name: normalized.name,
    icon: normalized.icon,
    order: normalized.order,
    active: normalized.active,
    updatedAt: adapter.serverTimestamp(),
  };

  await adapter.updateDoc(docRef, payload);
  clearCategoriesCache(adapter);
  return {
    ...existingData,
    id,
    slug: existingData.slug || id,
    ...payload,
  };
}

export async function saveCategory(categoryData, adapter = getLocalCatalogAdapter()) {
  if (categoryData?.id) {
    const existing = await getCategoryById(categoryData.id, adapter);
    if (existing) {
      return updateCategory(categoryData.id, categoryData, adapter);
    }
  }
  return createCategory(categoryData, adapter);
}

export async function toggleCategoryStatus(id, nextActive, adapter = getLocalCatalogAdapter()) {
  if (!id) throw new Error('Se requiere el identificador de la categoría.');
  const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, id);
  const existing = await adapter.getDoc(docRef);
  if (!existing.exists()) {
    throw new Error(`La categoría "${id}" no existe.`);
  }
  await adapter.updateDoc(docRef, {
    active: Boolean(nextActive),
    updatedAt: adapter.serverTimestamp(),
  });
  clearCategoriesCache(adapter);
  return Boolean(nextActive);
}

/**
 * Reordena categorías validando existencia, ausencia de duplicados y órdenes únicos.
 * @param {string[]} orderedIds
 * @param {Object} [adapter]
 */
export async function reorderCategories(orderedIds = [], adapter = getLocalCatalogAdapter()) {
  const { isValid, error, cleanIds } = validateReorderIds(orderedIds);
  if (!isValid) {
    throw new Error(error);
  }

  for (const catId of cleanIds) {
    const docSnap = await adapter.getDoc(adapter.doc(adapter.db, CATEGORIES_COLLECTION, catId));
    if (!docSnap.exists()) {
      throw new Error(`La categoría "${catId}" no existe para reordenar.`);
    }
  }

  // Asegurar órdenes únicos secuenciales incluso si se pasó un subconjunto de IDs
  const allSnap = await adapter.getDocs(adapter.collection(adapter.db, CATEGORIES_COLLECTION));
  const remaining = [];
  const includedSet = new Set(cleanIds);
  allSnap.forEach((docSnap) => {
    if (!includedSet.has(docSnap.id)) {
      remaining.push({ id: docSnap.id, ...docSnap.data() });
    }
  });
  const sortedRemaining = sortCatalogItems(remaining).map((item) => item.id);
  const finalOrderIds = [...cleanIds, ...sortedRemaining];

  const batch = adapter.writeBatch(adapter.db);
  finalOrderIds.forEach((catId, index) => {
    const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, catId);
    batch.update(docRef, {
      order: index + 1,
      updatedAt: adapter.serverTimestamp(),
    });
  });

  await batch.commit();
  clearCategoriesCache(adapter);
  return true;
}

export async function validateCategoryDeletion(id, adapter = getLocalCatalogAdapter()) {
  if (!id) {
    return { canDelete: false, reason: 'Identificador inválido.', specialtyCount: 0, legacyCourseCount: 0 };
  }

  const specsRef = adapter.collection(adapter.db, SPECIALTIES_COLLECTION);
  const specSnap = await adapter.getDocs(
    adapter.query(specsRef, adapter.where('categoryId', '==', id), adapter.limit(1))
  );

  if (!specSnap.empty) {
    return {
      canDelete: false,
      reason: 'No se puede eliminar la categoría porque tiene especialidades asociadas.',
      specialtyCount: specSnap.size,
      legacyCourseCount: 0,
    };
  }

  const legacyKeys = Array.from(new Set([id, ...getLegacyKeysForCategory(id)]));
  const coursesRef = adapter.collection(adapter.db, COURSES_COLLECTION);

  for (const key of legacyKeys) {
    const courseSnap = await adapter.getDocs(
      adapter.query(coursesRef, adapter.where('category', '==', key))
    );
    let hasUnmigratedCourse = false;
    courseSnap.forEach((docSnap) => {
      if (!docSnap.data()?.specialtyId) {
        hasUnmigratedCourse = true;
      }
    });
    if (hasUnmigratedCourse) {
      return {
        canDelete: false,
        reason: 'No se puede eliminar la categoría porque existen cursos legacy vinculados a ella.',
        specialtyCount: 0,
        legacyCourseCount: 1,
      };
    }
  }

  return { canDelete: true, reason: null, specialtyCount: 0, legacyCourseCount: 0 };
}

export async function deleteCategory(id, adapter = getLocalCatalogAdapter()) {
  const check = await validateCategoryDeletion(id, adapter);
  if (!check.canDelete) {
    throw new Error(check.reason);
  }

  const docRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, id);
  await adapter.deleteDoc(docRef);
  clearCategoriesCache(adapter);
  return true;
}
