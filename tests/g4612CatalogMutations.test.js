import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applySavedCatalogItem,
  applyCatalogStatusToggle,
  applySpecialtyCategoryReassignment,
  applyDeletedCatalogItem,
} from '../src/utils/catalogMutationState.js';
import {
  isSpecialtyEffectivelyActive,
  isCoursePubliclyVisible,
} from '../src/utils/catalogUtils.js';
import { createMemoryCatalogAdapter } from '../src/services/catalogLocalAdapter.js';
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
  toggleSpecialtyStatus,
  reassignSpecialtyCategory,
  reorderSpecialties,
  deleteSpecialty,
  clearSpecialtiesCache,
} from '../src/services/specialtiesService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('G.4.6.12: mutaciones locales de categorías (crear sin duplicados, editar, toggle, eliminar) e inmutabilidad', () => {
  const initial = [
    { id: 'tecnologia', name: 'Tecnología', order: 1, active: true },
  ];

  // 1) Crear categoría sin duplicados
  const created = applySavedCatalogItem(initial, { id: 'idiomas', name: 'Idiomas', order: 2, active: true });
  assert.equal(created.length, 2);
  assert.equal(initial.length, 1);

  const noDup = applySavedCatalogItem(created, { id: 'idiomas', name: 'Idiomas', order: 2, active: true }, created[1]);
  assert.equal(noDup.length, 2);

  // 2) Editar categoría
  const edited = applySavedCatalogItem(noDup, { id: 'idiomas', name: 'Idiomas y Lenguas', order: 2, active: true }, noDup[1]);
  assert.equal(edited.find((c) => c.id === 'idiomas').name, 'Idiomas y Lenguas');

  // 3) Cambiar estado de categoría
  const toggled = applyCatalogStatusToggle(edited, 'idiomas', false);
  assert.equal(toggled.find((c) => c.id === 'idiomas').active, false);

  // 4) Eliminar categoría
  const deleted = applyDeletedCatalogItem(toggled, 'idiomas');
  assert.equal(deleted.length, 1);
  assert.equal(deleted.some((c) => c.id === 'idiomas'), false);
});

test('G.4.6.12: mutaciones locales de especialidades (crear, editar, toggle, reasignar) y consistencia entre consumidores', () => {
  const categories = [
    { id: 'tecnologia', name: 'Tecnología', order: 1, active: true },
    { id: 'inactiva', name: 'Inactiva', order: 2, active: false },
  ];

  // 5) Crear especialidad
  let specs = applySavedCatalogItem([], {
    id: 'soporte-pc',
    name: 'Soporte PC',
    categoryId: 'tecnologia',
    order: 1,
    active: true,
  });
  assert.equal(specs.length, 1);

  // 6) Editar especialidad
  specs = applySavedCatalogItem(specs, {
    id: 'soporte-pc',
    name: 'Soporte Técnico PC',
    categoryId: 'tecnologia',
    order: 1,
    active: true,
  }, specs[0]);
  assert.equal(specs[0].name, 'Soporte Técnico PC');

  // 7) Cambiar estado de especialidad
  specs = applyCatalogStatusToggle(specs, 'soporte-pc', false);
  assert.equal(isSpecialtyEffectivelyActive(specs[0], categories), false);
  specs = applyCatalogStatusToggle(specs, 'soporte-pc', true);
  assert.equal(isSpecialtyEffectivelyActive(specs[0], categories), true);

  // 8 & 12) Reasignar especialidad a categoría inactiva afecta visibilidad pública derivada
  const reassigned = applySpecialtyCategoryReassignment(specs, 'soporte-pc', 'inactiva');
  assert.equal(reassigned[0].categoryId, 'inactiva');
  assert.equal(isSpecialtyEffectivelyActive(reassigned[0], categories), false);
  assert.equal(isCoursePubliclyVisible({ status: 'active', specialtyId: 'soporte-pc' }, reassigned, categories), false);
});

test('G.4.6.12: invalidación selectiva de caché, error de escritura y reordenamiento en adaptador', async () => {
  const adapter = createMemoryCatalogAdapter();
  clearCategoriesCache(adapter);
  clearSpecialtiesCache(adapter);

  let catReads = 0;
  let specReads = 0;
  const origGetDocs = adapter.getDocs;
  adapter.getDocs = async (ref) => {
    const colName = ref?.collectionName || '';
    if (colName === 'categories') catReads += 1;
    if (colName === 'specialties') specReads += 1;
    return origGetDocs(ref);
  };

  const origCollection = adapter.collection;
  adapter.collection = (dbRef, name) => ({ ...origCollection(dbRef, name), collectionName: name });

  await getCategories(false, adapter);
  await getSpecialties(false, null, adapter);
  assert.equal(catReads, 1);
  assert.equal(specReads, 1);

  // Mutar categoría invalida SOLO categories (specialties permanece cacheada)
  const createdCat = await createCategory({ name: 'Nueva Cat', slug: 'nueva-cat', icon: 'ri-star-line', order: 99, active: true }, adapter);
  assert.equal(createdCat.id, 'nueva-cat');
  await updateCategory('nueva-cat', { name: 'Nueva Cat Edit', icon: 'ri-star-line', order: 99, active: true }, adapter);
  await toggleCategoryStatus('nueva-cat', false, adapter);
  const catReadsBefore = catReads;
  await getCategories(false, adapter);
  await getSpecialties(false, null, adapter);
  assert.equal(catReads, catReadsBefore + 1);
  assert.equal(specReads, 1);

  // Error de escritura conserva estado anterior
  await assert.rejects(
    createSpecialty({ name: 'Fallida', categoryId: 'nueva-cat' }, adapter),
    /inactiva/i
  );

  // Mutar especialidad invalida SOLO specialties (categories permanece cacheada)
  await createSpecialty({ name: 'Nueva Spec', slug: 'nueva-spec', categoryId: 'tecnologia', order: 99, active: true }, adapter);
  await updateSpecialty('nueva-spec', { name: 'Nueva Spec Edit', categoryId: 'tecnologia', order: 99, active: true }, adapter);
  await toggleSpecialtyStatus('nueva-spec', false, adapter);
  const reassignedResult = await reassignSpecialtyCategory('nueva-spec', 'idiomas', adapter);
  assert.equal(reassignedResult.categoryId, 'idiomas');
  const updatedWithConfirmedId = applySpecialtyCategoryReassignment(
    [{ id: 'nueva-spec', categoryId: 'tecnologia' }],
    'nueva-spec',
    reassignedResult.categoryId
  );
  assert.equal(typeof updatedWithConfirmedId[0].categoryId, 'string');
  assert.equal(updatedWithConfirmedId[0].categoryId, 'idiomas');
  const specReadsBefore = specReads;
  await getCategories(false, adapter);
  await getSpecialties(false, null, adapter);
  assert.equal(catReads, catReadsBefore + 1);
  assert.equal(specReads, specReadsBefore + 1);

  // 10) Reordenamiento conserva orden correcto
  const allCats = await getCategories(false, adapter);
  const reversedCatIds = allCats.map((c) => c.id).reverse();
  await reorderCategories(reversedCatIds, adapter);
  const afterCatReorder = await getCategories(false, adapter);
  assert.deepEqual(afterCatReorder.map((c) => c.id), reversedCatIds);

  const allSpecs = await getSpecialties(false, null, adapter);
  const reversedSpecIds = allSpecs.map((s) => s.id).reverse();
  await reorderSpecialties(reversedSpecIds, adapter);
  const afterSpecReorder = await getSpecialties(false, null, adapter);
  assert.deepEqual(afterSpecReorder.map((s) => s.id), reversedSpecIds);

  await deleteSpecialty('nueva-spec', adapter);
  await deleteCategory('nueva-cat', adapter);
});

test('G.4.6.12: invariante estático — CategoriesTab y SpecialtiesTab solo usan refreshCatalog en reorder', () => {
  const catTab = fs.readFileSync(path.join(ROOT, 'src/components/admin/tabs/CategoriesTab.jsx'), 'utf8');
  const specTab = fs.readFileSync(path.join(ROOT, 'src/components/admin/tabs/SpecialtiesTab.jsx'), 'utf8');

  assert.equal((catTab.match(/refreshCatalog\(\)/g) || []).length, 1);
  assert.equal((specTab.match(/refreshCatalog\(\)/g) || []).length, 1);
  assert.match(catTab, /reorderCategories[\s\S]*refreshCatalog\(\)/);
  assert.match(specTab, /reorderSpecialties[\s\S]*refreshCatalog\(\)/);
});
