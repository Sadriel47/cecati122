import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_COLLECTIONS,
  ALLOWED_SINGLETON_DOCS,
  DEFAULT_SNAPSHOT_ROOT,
  EXPECTED_PROD_PROJECT_ID,
} from './config.mjs';
import {
  classifyImageReference,
  serializeFirestoreValue,
  sha256Hex,
} from './serializer.mjs';

/**
 * Ejecuta la exportación lógica en modo de solo lectura y construye manifiesto + hashes SHA-256
 * sin descargar archivos binarios de Storage ni incluir tokens de descarga.
 *
 * @param {{
 *   reader: {
 *     readOnly: boolean,
 *     readCollection: (name: string) => Promise<Array<{ id: string, data: Record<string, unknown> }>>,
 *     readSingletonDoc: (docPath: string) => Promise<{ id: string, path: string, data: Record<string, unknown> } | null>,
 *     inspectStorageBucket: (bucketName: string) => Promise<object>,
 *   },
 *   bucketName?: string | null,
 *   collections?: string[],
 *   singletonDocs?: string[],
 *   exportedAt?: string,
 * }} params
 */
export async function buildReadOnlySnapshot({
  reader,
  bucketName = null,
  collections = ALLOWED_COLLECTIONS,
  singletonDocs = ALLOWED_SINGLETON_DOCS,
  exportedAt = new Date().toISOString(),
}) {
  if (!reader || reader.readOnly !== true) {
    throw new Error('❌ Se requiere un lector estrictamente de solo lectura (readOnly === true).');
  }

  const firestoreData = {};
  const counts = {};
  const hashes = {};
  const imageInventory = {
    firebaseStorage: [],
    localAsset: [],
    externalUrl: [],
  };

  for (const colName of collections) {
    if (!ALLOWED_COLLECTIONS.includes(colName)) {
      throw new Error(`❌ Colección fuera de la lista permitida: "${colName}".`);
    }

    const docs = await reader.readCollection(colName);
    const serializedDocs = docs.map((d) => ({
      id: d.id,
      data: serializeFirestoreValue(d.data),
    }));

    firestoreData[colName] = serializedDocs;
    counts[colName] = serializedDocs.length;
    hashes[`firestore/${colName}.json`] = sha256Hex(JSON.stringify(serializedDocs));

    if (colName === 'courses' || colName === 'posts' || colName === 'testimonials') {
      for (const item of serializedDocs) {
        const rawImg =
          item.data?.image ||
          item.data?.featuredImage ||
          item.data?.avatar ||
          item.data?.imageUrl ||
          item.data?.avatarUrl ||
          null;
        const classified = classifyImageReference(rawImg);
        if (classified.kind === 'firebase_storage') {
          imageInventory.firebaseStorage.push({
            collection: colName,
            docId: item.id,
            storagePath: classified.storagePath,
            sanitizedRef: classified.sanitizedRef,
          });
        } else if (classified.kind === 'local_asset') {
          imageInventory.localAsset.push({ collection: colName, docId: item.id, path: classified.sanitizedRef });
        } else if (classified.kind === 'external_url') {
          imageInventory.externalUrl.push({ collection: colName, docId: item.id, url: classified.sanitizedRef });
        }
      }
    }
  }

  const singletons = {};
  for (const docPath of singletonDocs) {
    if (!ALLOWED_SINGLETON_DOCS.includes(docPath)) {
      throw new Error(`❌ Singleton fuera de la lista permitida: "${docPath}".`);
    }
    const docData = await reader.readSingletonDoc(docPath);
    if (docData) {
      const serialized = { id: docData.id, path: docData.path, data: serializeFirestoreValue(docData.data) };
      singletons[docPath] = serialized;
      const safeKey = `firestore/${docPath.replace('/', '_')}.json`;
      hashes[safeKey] = sha256Hex(JSON.stringify(serialized));
    }
  }

  const storageAudit = await reader.inspectStorageBucket(bucketName);

  const manifest = {
    schemaVersion: 1,
    sourceProjectId: EXPECTED_PROD_PROJECT_ID,
    exportedAt,
    sanitized: false,
    counts,
    storageAudit: {
      bucket: storageAudit.bucket,
      state: storageAudit.state,
      exists: storageAudit.exists,
      objectCount: storageAudit.objectCount,
      error: storageAudit.error || null,
    },
    imageSummary: {
      firebaseStorageRefs: imageInventory.firebaseStorage.length,
      localAssets: imageInventory.localAsset.length,
      externalUrls: imageInventory.externalUrl.length,
    },
    hashes,
  };

  return {
    manifest,
    firestoreData,
    singletons,
    imageInventory,
    storageObjects: storageAudit.objects || [],
  };
}

/**
 * Persiste el snapshot únicamente dentro de .tmp/snapshots/ (ignorado por Git y fuera de dist/src/public).
 */
export function writeSnapshotBundle(snapshot, targetDir) {
  const resolvedRoot = DEFAULT_SNAPSHOT_ROOT;
  const resolvedTarget = path.resolve(targetDir);

  if (!resolvedTarget.startsWith(resolvedRoot + path.sep) && resolvedTarget !== resolvedRoot) {
    throw new Error(`❌ [FAIL-CLOSED] Destino fuera de ${resolvedRoot}: "${resolvedTarget}".`);
  }

  fs.mkdirSync(path.join(resolvedTarget, 'firestore'), { recursive: true, mode: 0o700 });

  for (const [colName, docs] of Object.entries(snapshot.firestoreData)) {
    fs.writeFileSync(
      path.join(resolvedTarget, 'firestore', `${colName}.json`),
      JSON.stringify(docs, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  for (const [docPath, docObj] of Object.entries(snapshot.singletons)) {
    fs.writeFileSync(
      path.join(resolvedTarget, 'firestore', `${docPath.replace('/', '_')}.json`),
      JSON.stringify(docObj, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  fs.writeFileSync(
    path.join(resolvedTarget, 'manifest.json'),
    JSON.stringify(snapshot.manifest, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );

  return resolvedTarget;
}
