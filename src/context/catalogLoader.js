import { getCategories, clearCategoriesCache } from '../services/categoriesService.js';
import { getSpecialties, clearSpecialtiesCache } from '../services/specialtiesService.js';
import { sortCatalogItems } from '../utils/catalogUtils.js';

/**
 * Controlador asíncrono reutilizable y testeable para carga, deduplicación,
 * manejo de errores y protección contra respuestas fuera de orden o desmontaje.
 */
export function createCatalogLoader({
  getAdapter,
  onStateChange,
  isMounted = () => true,
  fetchCategories = getCategories,
  fetchSpecialties = getSpecialties,
}) {
  let requestId = 0;
  let inFlightPromise = null;

  const load = async (forceInvalidate = false) => {
    if (inFlightPromise && !forceInvalidate) {
      return inFlightPromise;
    }

    const currentReqId = ++requestId;
    if (isMounted()) {
      onStateChange({ loading: true, error: null });
    }

    const promise = (async () => {
      try {
        const activeAdapter = getAdapter();

        if (forceInvalidate) {
          clearCategoriesCache(activeAdapter);
          clearSpecialtiesCache(activeAdapter);
        }

        const [cats, specs] = await Promise.all([
          fetchCategories(false, activeAdapter),
          fetchSpecialties(false, null, activeAdapter),
        ]);

        if (!isMounted() || currentReqId !== requestId) {
          return { discarded: true };
        }

        const sortedCats = sortCatalogItems(cats);
        const sortedSpecs = sortCatalogItems(specs);
        onStateChange({
          categories: sortedCats,
          specialties: sortedSpecs,
          loading: false,
          error: null,
        });
        return { categories: sortedCats, specialties: sortedSpecs };
      } catch (err) {
        if (!isMounted() || currentReqId !== requestId) {
          return { discarded: true };
        }
        onStateChange({
          loading: false,
          error: err?.message || 'Error al cargar el catálogo',
        });
        return { error: err };
      } finally {
        if (inFlightPromise === promise) {
          inFlightPromise = null;
        }
      }
    })();

    inFlightPromise = promise;
    return promise;
  };

  return {
    load,
    refresh: () => load(true),
    getInFlightCount: () => (inFlightPromise ? 1 : 0),
  };
}
