import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { resolveCatalogAdapter } from '../services/catalogLocalAdapter.js';
import { createFirestoreCategoriesAdapter } from '../services/categoriesService.js';
import { createCatalogLoader } from './catalogLoader.js';
import {
  resolveCourseSpecialty as resolveCourseSpecialtyHelper,
  resolveCourseCategory as resolveCourseCategoryHelper,
  isSpecialtyEffectivelyActive,
  isCoursePubliclyVisible,
} from '../utils/catalogUtils.js';
import {
  applySavedCatalogItem,
  applyCatalogStatusToggle,
  applySpecialtyCategoryReassignment,
  applyDeletedCatalogItem,
} from '../utils/catalogMutationState.js';

const CatalogContext = createContext(null);

/**
 * Fuente por defecto en runtime: 'firestore' (catálogo dinámico persistente).
 * El adaptador local en memoria queda reservado únicamente para pruebas explícitas.
 */
export const DEFAULT_CATALOG_SOURCE = 'firestore';

export function CatalogProvider({
  children,
  sourceMode = DEFAULT_CATALOG_SOURCE,
  allowRemoteFirestore = true,
  firestoreAdapter = null,
  customAdapter = null,
  autoLoad = true,
}) {
  const [categories, setCategories] = useState([]);
  const [specialties, setSpecialties] = useState([]);
  const [loading, setLoading] = useState(Boolean(autoLoad));
  const [error, setError] = useState(null);

  const isMountedRef = useRef(true);
  const hasRequestedRef = useRef(Boolean(autoLoad));
  const mutationVersionRef = useRef(0);
  const loadStartVersionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const activeAdapter = useMemo(() => {
    if (customAdapter) return customAdapter;
    const resolvedFirestoreAdapter =
      sourceMode === 'firestore' && allowRemoteFirestore
        ? firestoreAdapter || createFirestoreCategoriesAdapter()
        : firestoreAdapter;
    return resolveCatalogAdapter(sourceMode, {
      allowRemoteFirestore,
      firestoreAdapter: resolvedFirestoreAdapter,
    });
  }, [sourceMode, allowRemoteFirestore, firestoreAdapter, customAdapter]);

  const loader = useMemo(() => {
    return createCatalogLoader({
      getAdapter: () => activeAdapter,
      isMounted: () => isMountedRef.current,
      onStateChange: (patch) => {
        if (patch.loading === true) {
          loadStartVersionRef.current = mutationVersionRef.current;
        }
        const isStaleLoadResult =
          (patch.categories !== undefined || patch.specialties !== undefined) &&
          loadStartVersionRef.current !== mutationVersionRef.current;

        if (!isStaleLoadResult) {
          if (patch.categories !== undefined) setCategories(patch.categories);
          if (patch.specialties !== undefined) setSpecialties(patch.specialties);
        }
        if (patch.loading !== undefined) setLoading(patch.loading);
        if (patch.error !== undefined) setError(patch.error);
      },
    });
  }, [activeAdapter]);

  const applySavedCategory = useCallback((savedCategory, existing = null) => {
    mutationVersionRef.current += 1;
    setCategories((prev) => applySavedCatalogItem(prev, savedCategory, existing));
  }, []);

  const applyCategoryStatusToggle = useCallback((categoryId, nextActive) => {
    mutationVersionRef.current += 1;
    setCategories((prev) => applyCatalogStatusToggle(prev, categoryId, nextActive));
  }, []);

  const applyDeletedCategory = useCallback((categoryId) => {
    mutationVersionRef.current += 1;
    setCategories((prev) => applyDeletedCatalogItem(prev, categoryId));
  }, []);

  const applySavedSpecialty = useCallback((savedSpecialty, existing = null) => {
    mutationVersionRef.current += 1;
    setSpecialties((prev) => applySavedCatalogItem(prev, savedSpecialty, existing));
  }, []);

  const applySpecialtyStatusToggle = useCallback((specialtyId, nextActive) => {
    mutationVersionRef.current += 1;
    setSpecialties((prev) => applyCatalogStatusToggle(prev, specialtyId, nextActive));
  }, []);

  const applySpecialtyReassignment = useCallback((specialtyId, nextCategoryId) => {
    mutationVersionRef.current += 1;
    setSpecialties((prev) => applySpecialtyCategoryReassignment(prev, specialtyId, nextCategoryId));
  }, []);

  const applyDeletedSpecialty = useCallback((specialtyId) => {
    mutationVersionRef.current += 1;
    setSpecialties((prev) => applyDeletedCatalogItem(prev, specialtyId));
  }, []);

  useEffect(() => {
    if (autoLoad) {
      hasRequestedRef.current = true;
      loader.load(false);
    }
  }, [loader, autoLoad]);

  const ensureLoaded = useCallback(() => {
    if (hasRequestedRef.current) return undefined;
    hasRequestedRef.current = true;
    return loader.load(false);
  }, [loader]);

  const refreshCatalog = useCallback(async () => {
    hasRequestedRef.current = true;
    return loader.refresh();
  }, [loader]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active === true),
    [categories]
  );

  const activeSpecialties = useMemo(
    () => specialties.filter((s) => isSpecialtyEffectivelyActive(s, categories)),
    [specialties, categories]
  );

  const getCategoryById = useCallback(
    (id) => categories.find((c) => c.id === id) || null,
    [categories]
  );

  const getSpecialtyById = useCallback(
    (id) => specialties.find((s) => s.id === id) || null,
    [specialties]
  );

  const getSpecialtiesByCategory = useCallback(
    (categoryId, activeOnly = false) => {
      const source = activeOnly ? activeSpecialties : specialties;
      return source.filter((s) => s.categoryId === categoryId);
    },
    [specialties, activeSpecialties]
  );

  const resolveSpecialtyCategory = useCallback(
    (specialtyOrId) => {
      const spec = typeof specialtyOrId === 'string'
        ? specialties.find((s) => s.id === specialtyOrId)
        : specialtyOrId;
      if (!spec?.categoryId) return null;
      return categories.find((c) => c.id === spec.categoryId) || null;
    },
    [categories, specialties]
  );

  const resolveCourseSpecialty = useCallback(
    (course) => resolveCourseSpecialtyHelper(course, specialties),
    [specialties]
  );

  const resolveCourseCategory = useCallback(
    (course) => resolveCourseCategoryHelper(course, specialties, categories),
    [specialties, categories]
  );

  const isSpecialtyAndCategoryActive = useCallback(
    (specialtyOrId) => {
      const spec = typeof specialtyOrId === 'string'
        ? specialties.find((s) => s.id === specialtyOrId)
        : specialtyOrId;
      return isSpecialtyEffectivelyActive(spec, categories);
    },
    [specialties, categories]
  );

  const isCourseVisibleInPublicCatalog = useCallback(
    (course) => isCoursePubliclyVisible(course, specialties, categories),
    [specialties, categories]
  );

  const getCourseCategoryBadge = useCallback(
    (course) => {
      const specialty = resolveCourseSpecialtyHelper(course, specialties);
      const category = resolveCourseCategoryHelper(course, specialties, categories);

      if (specialty) {
        return {
          label: specialty.shortLabel || specialty.name,
          fullLabel: specialty.name,
          icon: specialty.icon || category?.icon || 'ri-book-open-line',
          specialtyId: specialty.id,
          categoryId: category?.id || specialty.categoryId,
        };
      }

      if (category) {
        return {
          label: category.name,
          fullLabel: category.name,
          icon: category.icon || 'ri-book-open-line',
          specialtyId: null,
          categoryId: category.id,
        };
      }

      const fallback = course?.category ? String(course.category) : 'General';
      return {
        label: fallback.charAt(0).toUpperCase() + fallback.slice(1),
        fullLabel: fallback,
        icon: 'ri-book-open-line',
        specialtyId: null,
        categoryId: null,
      };
    },
    [specialties, categories]
  );

  const value = useMemo(
    () => ({
      categories,
      activeCategories,
      specialties,
      activeSpecialties,
      loading,
      error,
      sourceMode,
      adapter: activeAdapter,
      ensureLoaded,
      refreshCatalog,
      applySavedCategory,
      applyCategoryStatusToggle,
      applyDeletedCategory,
      applySavedSpecialty,
      applySpecialtyStatusToggle,
      applySpecialtyReassignment,
      applyDeletedSpecialty,
      getCategoryById,
      getSpecialtyById,
      getSpecialtiesByCategory,
      resolveSpecialtyCategory,
      resolveCourseSpecialty,
      resolveCourseCategory,
      isSpecialtyAndCategoryActive,
      isCourseVisibleInPublicCatalog,
      getCourseCategoryBadge,
    }),
    [
      categories,
      activeCategories,
      specialties,
      activeSpecialties,
      loading,
      error,
      sourceMode,
      activeAdapter,
      ensureLoaded,
      refreshCatalog,
      applySavedCategory,
      applyCategoryStatusToggle,
      applyDeletedCategory,
      applySavedSpecialty,
      applySpecialtyStatusToggle,
      applySpecialtyReassignment,
      applyDeletedSpecialty,
      getCategoryById,
      getSpecialtyById,
      getSpecialtiesByCategory,
      resolveSpecialtyCategory,
      resolveCourseSpecialty,
      resolveCourseCategory,
      isSpecialtyAndCategoryActive,
      isCourseVisibleInPublicCatalog,
      getCourseCategoryBadge,
    ]
  );

  return (
    <CatalogContext.Provider value={value}>
      {children}
    </CatalogContext.Provider>
  );
}

export function useCatalog() {
  const context = useContext(CatalogContext);
  if (!context) {
    throw new Error('useCatalog debe ser usado dentro de un CatalogProvider');
  }
  useEffect(() => {
    context.ensureLoaded?.();
  }, [context]);
  return context;
}
