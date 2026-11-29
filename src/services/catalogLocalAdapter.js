import { INITIAL_CATEGORIES, INITIAL_SPECIALTIES } from '../data/catalogFixtures.js';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Crea un adaptador compatible con las operaciones Firestore usadas por
 * categoriesService y specialtiesService, respaldado únicamente en memoria.
 * @param {Object} [seed]
 */
export function createMemoryCatalogAdapter(seed = {}) {
  const store = {
    categories: new Map(
      (seed.categories || INITIAL_CATEGORIES).map((c) => [c.id, clone(c)])
    ),
    specialties: new Map(
      (seed.specialties || INITIAL_SPECIALTIES).map((s) => [s.id, clone(s)])
    ),
    courses: new Map(
      (seed.courses || []).map((course) => [course.id, clone(course)])
    ),
  };

  const makeSnap = (id, data) => ({
    id,
    exists: () => data !== undefined,
    data: () => (data ? clone(data) : undefined),
  });

  const makeQuerySnap = (entries) => ({
    empty: entries.length === 0,
    size: entries.length,
    forEach(cb) {
      entries.forEach(([id, data]) => cb(makeSnap(id, data)));
    },
  });

  return {
    isLocalMemory: true,
    db: store,
    collection: (dbRef, name) => ({ type: 'collection', name, dbRef }),
    doc: (dbRef, name, id) => ({ type: 'doc', name, id, dbRef }),
    where: (field, op, value) => ({ type: 'where', field, op, value }),
    limit: (count) => ({ type: 'limit', count }),
    query: (colRef, ...constraints) => ({ type: 'query', colRef, constraints }),
    serverTimestamp: () => new Date().toISOString(),
    getDoc: async (docRef) => {
      const col = store[docRef.name];
      return makeSnap(docRef.id, col?.get(docRef.id));
    },
    getDocs: async (target) => {
      const colName = target.type === 'query' ? target.colRef.name : target.name;
      const constraints = target.type === 'query' ? target.constraints : [];
      const col = store[colName];
      let entries = col ? Array.from(col.entries()) : [];

      for (const c of constraints) {
        if (c.type === 'where' && c.op === '==') {
          entries = entries.filter(([, data]) => data?.[c.field] === c.value);
        }
      }
      for (const c of constraints) {
        if (c.type === 'limit') {
          entries = entries.slice(0, c.count);
        }
      }
      return makeQuerySnap(entries);
    },
    setDoc: async (docRef, payload) => {
      store[docRef.name].set(docRef.id, clone(payload));
    },
    updateDoc: async (docRef, payload) => {
      const prev = store[docRef.name].get(docRef.id);
      if (!prev) {
        throw new Error(`Documento no encontrado: ${docRef.name}/${docRef.id}`);
      }
      store[docRef.name].set(docRef.id, { ...clone(prev), ...clone(payload) });
    },
    deleteDoc: async (docRef) => {
      store[docRef.name].delete(docRef.id);
    },
    writeBatch: () => {
      const ops = [];
      return {
        update(docRef, payload) {
          ops.push({ docRef, payload });
        },
        async commit() {
          for (const op of ops) {
            const prev = store[op.docRef.name].get(op.docRef.id);
            if (!prev) {
              throw new Error(`Documento no encontrado en batch: ${op.docRef.name}/${op.docRef.id}`);
            }
          }
          for (const op of ops) {
            const prev = store[op.docRef.name].get(op.docRef.id);
            store[op.docRef.name].set(op.docRef.id, { ...clone(prev), ...clone(op.payload) });
          }
        },
      };
    },
  };
}

let sharedLocalAdapter = createMemoryCatalogAdapter();

/**
 * Retorna el adaptador local en memoria compartido entre todos los servicios y CatalogContext.
 */
export function getLocalCatalogAdapter() {
  return sharedLocalAdapter;
}

/**
 * Restaura el almacén local en memoria a los fixtures iniciales (simula reinicio de sesión).
 * @param {Object} [seed]
 */
export function resetLocalCatalogStore(seed = {}) {
  sharedLocalAdapter = createMemoryCatalogAdapter(seed);
  return sharedLocalAdapter;
}

/**
 * Selector explícito de adaptador de catálogo.
 * Nunca realiza fallback automático entre fuentes ni conecta Firestore sin autorización explícita.
 * @param {'local'|'firestore'} sourceMode
 * @param {{ allowRemoteFirestore?: boolean, firestoreAdapter?: Object }} [options]
 */
export function resolveCatalogAdapter(sourceMode = 'local', options = {}) {
  if (sourceMode === 'local') {
    return getLocalCatalogAdapter();
  }

  if (sourceMode === 'firestore') {
    if (options.allowRemoteFirestore !== true || !options.firestoreAdapter) {
      throw new Error(
        'Acceso a Firestore remoto bloqueado: requiere configuración explícita y autorizada (allowRemoteFirestore: true).'
      );
    }
    return options.firestoreAdapter;
  }

  throw new Error(`Fuente de catálogo no configurada o desconocida: "${sourceMode}".`);
}
