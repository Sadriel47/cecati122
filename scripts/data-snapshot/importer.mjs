import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  validateEmulatorEnv,
  parseLocalEmulatorHost,
  assertEmulatorsReachable,
  EMULATOR_PROJECT_ID,
} from '../bootstrap/validateEmulatorEnv.mjs';
import {
  ALLOWED_COLLECTIONS,
  ALLOWED_SINGLETON_DOCS,
  FORBIDDEN_COLLECTIONS,
  EXPECTED_PROD_PROJECT_ID,
  DEFAULT_SNAPSHOT_ROOT,
} from './config.mjs';
import {
  deserializeFirestoreValue,
  serializeFirestoreValue,
  verifySha256,
} from './serializer.mjs';
import {
  assertSafeSnapshotPath,
  scanSnapshotPrivacyAndSecrets,
  validateSnapshotReferences,
} from './sanitizer.mjs';

export const SUPPORTED_SCHEMA_VERSION = 1;

/**
 * Valida de forma estricta (fail-closed) que el importador apunte exclusivamente
 * a Auth, Firestore y Storage Emulators locales.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ target?: string, projectId?: string }} [options]
 */
export function validateImporterTargetEnv(env = process.env, options = {}) {
  const target = String(options.target || env.SNAPSHOT_IMPORT_TARGET || 'emulator').trim().toLowerCase();
  if (target !== 'emulator') {
    throw new Error(
      `❌ [FAIL-CLOSED] Destino "${target}" prohibido. El importador solo admite target="emulator".`
    );
  }

  if (String(env.VITE_USE_EMULATORS || '').trim().toLowerCase() === 'false') {
    throw new Error('❌ [FAIL-CLOSED] Configuración contradictoria: VITE_USE_EMULATORS=false.');
  }

  const baseEnv = validateEmulatorEnv(env, { projectId: options.projectId });
  if (baseEnv.projectId !== EMULATOR_PROJECT_ID) {
    throw new Error(`❌ [FAIL-CLOSED] Proyecto inválido para importación: "${baseEnv.projectId}".`);
  }

  const storage = parseLocalEmulatorHost(
    env.FIREBASE_STORAGE_EMULATOR_HOST,
    'FIREBASE_STORAGE_EMULATOR_HOST'
  );

  return {
    ...baseEnv,
    target: 'emulator',
    storage,
  };
}

/**
 * Verifica conectividad HTTP con Auth, Firestore y Storage Emulators antes de importar.
 */
export async function assertAllEmulatorsReachable(envConfig, timeoutMs = 2500) {
  await assertEmulatorsReachable(envConfig, timeoutMs);
  const storageUrl = `http://${envConfig.storage.address}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(storageUrl, { method: 'GET', signal: controller.signal });
  } catch (err) {
    throw new Error(
      `❌ [FAIL-CLOSED] Storage Emulator no responde en ${storageUrl}. Detalle: ${err?.message || err}`
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Carga y valida integralmente un snapshot sanitizado desde disco antes de cualquier escritura.
 */
export function loadAndValidateSanitizedSnapshot(inputDir) {
  const safeDir = assertSafeSnapshotPath(inputDir);
  const manifestPath = path.join(safeDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`❌ [FAIL-CLOSED] Falta manifest.json en "${safeDir}".`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (manifest.sanitized !== true) {
    throw new Error('❌ [FAIL-CLOSED] Snapshot rechazado: manifest.sanitized !== true.');
  }
  if (manifest.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    throw new Error(`❌ [FAIL-CLOSED] schemaVersion no compatible: ${String(manifest.schemaVersion)}.`);
  }
  if (typeof manifest.sanitizationVersion !== 'string' || !manifest.sanitizationVersion.trim()) {
    throw new Error('❌ [FAIL-CLOSED] Falta sanitizationVersion en manifest.json.');
  }
  if (manifest.sourceProjectId !== EXPECTED_PROD_PROJECT_ID) {
    throw new Error(`❌ [FAIL-CLOSED] sourceProjectId inesperado: "${String(manifest.sourceProjectId)}".`);
  }

  // G.3.4 §8: Rechazar si el snapshot declara objetos binarios Storage reales
  if (
    (manifest.storageAudit && Number(manifest.storageAudit.objectCount || 0) > 0) ||
    (manifest.imageSummary && Number(manifest.imageSummary.firebaseStorageRefs || 0) > 0)
  ) {
    throw new Error(
      '❌ [FAIL-CLOSED] Snapshot declara objetos o referencias de Firebase Storage reales; la importación de binarios Storage no está autorizada en esta fase.'
    );
  }

  const firestoreDir = path.join(safeDir, 'firestore');
  if (!fs.existsSync(firestoreDir)) {
    throw new Error('❌ [FAIL-CLOSED] Falta el directorio firestore/ en el snapshot.');
  }

  const declaredFiles = new Set(Array.isArray(manifest.files) ? manifest.files : Object.keys(manifest.hashes || {}));
  if (declaredFiles.size === 0) {
    throw new Error('❌ [FAIL-CLOSED] El manifiesto no declara archivos.');
  }

  // Verificar que no existan archivos adicionales no declarados en firestore/
  const actualDiskFiles = fs.readdirSync(firestoreDir).map((f) => `firestore/${f}`);
  for (const diskFile of actualDiskFiles) {
    if (!declaredFiles.has(diskFile)) {
      throw new Error(`❌ [FAIL-CLOSED] Archivo adicional no declarado en el manifiesto: "${diskFile}".`);
    }
  }

  const firestoreData = {};
  const singletons = {};

  for (const relFile of declaredFiles) {
    if (!relFile.startsWith('firestore/') || !relFile.endsWith('.json')) {
      throw new Error(`❌ [FAIL-CLOSED] Archivo no permitido en bundle: "${relFile}".`);
    }
    const fullPath = path.join(safeDir, relFile);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`❌ [FAIL-CLOSED] Archivo declarado faltante: "${relFile}".`);
    }

    const rawText = fs.readFileSync(fullPath, 'utf8');
    const parsed = JSON.parse(rawText);
    const expectedHash = manifest.hashes?.[relFile];
    if (!expectedHash || !verifySha256(JSON.stringify(parsed), expectedHash)) {
      throw new Error(`❌ [FAIL-CLOSED] Hash SHA-256 inválido para "${relFile}".`);
    }

    const baseName = relFile.slice('firestore/'.length, -'.json'.length);
    if (baseName === 'settings_contact') {
      singletons['settings/contact'] = parsed;
    } else {
      if (FORBIDDEN_COLLECTIONS.includes(baseName) || !ALLOWED_COLLECTIONS.includes(baseName)) {
        throw new Error(`❌ [FAIL-CLOSED] Colección privada o no permitida en snapshot: "${baseName}".`);
      }
      if (!Array.isArray(parsed)) {
        throw new Error(`❌ [FAIL-CLOSED] Formato inválido en "${relFile}": se esperaba un array.`);
      }
      firestoreData[baseName] = parsed;
    }
  }

  const snapshot = {
    manifest,
    firestoreData,
    singletons,
    storageObjects: [],
  };

  // Re-ejecutar escáner de privacidad y validador de referencias sobre los datos reales cargados
  const privacyScan = scanSnapshotPrivacyAndSecrets(snapshot);
  if (!privacyScan.passed) {
    throw new Error(
      `❌ [FAIL-CLOSED] PII o secretos detectados al validar snapshot (${privacyScan.findingsCount}): ` +
        privacyScan.findings.map((f) => `${f.collection}/${f.docId}:${f.field}(${f.kind})`).join(', ')
    );
  }

  const refCheck = validateSnapshotReferences(snapshot);
  if (!refCheck.passed) {
    throw new Error(
      `❌ [FAIL-CLOSED] Referencias inválidas en snapshot (${refCheck.errorsCount}): ` +
        refCheck.errors.map((e) => `${e.collection}/${e.docId}:${e.kind}`).join(', ')
    );
  }

  return snapshot;
}

/**
 * Importa colecciones y singletons validados en Firestore Emulator de forma idempotente y por lotes.
 */
export async function importSnapshotToFirestoreEmulator({
  db,
  snapshot,
  TimestampClass,
  replaceLocal = false,
}) {
  if (!db || !snapshot?.manifest?.sanitized) {
    throw new Error('❌ [FAIL-CLOSED] Se requiere instancia db válida y snapshot sanitizado.');
  }

  const stats = {
    collectionsProcessed: [],
    created: 0,
    updated: 0,
    unchanged: 0,
    deletedLocal: 0,
    preservedLocal: 0,
    perCollection: {},
  };

  const MAX_BATCH_OPS = 400;
  let batch = db.batch();
  let opsInBatch = 0;

  async function commitIfNeeded(force = false) {
    if (opsInBatch >= MAX_BATCH_OPS || (force && opsInBatch > 0)) {
      await batch.commit();
      batch = db.batch();
      opsInBatch = 0;
    }
  }

  for (const [colName, docs] of Object.entries(snapshot.firestoreData || {})) {
    if (!ALLOWED_COLLECTIONS.includes(colName)) {
      throw new Error(`❌ Colección no permitida para importación: "${colName}".`);
    }

    stats.collectionsProcessed.push(colName);
    const colRef = db.collection(colName);
    const existingSnap = await colRef.get();
    const existingById = new Map(
      existingSnap.docs.map((d) => [d.id, serializeFirestoreValue(d.data())])
    );
    const snapshotIds = new Set(docs.map((d) => d.id));

    let colCreated = 0;
    let colUpdated = 0;
    let colUnchanged = 0;
    let colDeleted = 0;
    let colPreserved = 0;

    for (const item of docs) {
      const targetRef = colRef.doc(item.id);
      const prevSerialized = existingById.get(item.id);

      if (!prevSerialized) {
        batch.set(targetRef, deserializeFirestoreValue(item.data, TimestampClass));
        opsInBatch++;
        colCreated++;
        stats.created++;
        await commitIfNeeded();
      } else if (JSON.stringify(prevSerialized) === JSON.stringify(item.data)) {
        colUnchanged++;
        stats.unchanged++;
      } else {
        batch.set(targetRef, deserializeFirestoreValue(item.data, TimestampClass));
        opsInBatch++;
        colUpdated++;
        stats.updated++;
        await commitIfNeeded();
      }
    }

    for (const existingId of existingById.keys()) {
      if (!snapshotIds.has(existingId)) {
        if (replaceLocal === true) {
          batch.delete(colRef.doc(existingId));
          opsInBatch++;
          colDeleted++;
          stats.deletedLocal++;
          await commitIfNeeded();
        } else {
          colPreserved++;
          stats.preservedLocal++;
        }
      }
    }

    stats.perCollection[colName] = {
      totalInSnapshot: docs.length,
      created: colCreated,
      updated: colUpdated,
      unchanged: colUnchanged,
      deletedLocal: colDeleted,
      preservedLocal: colPreserved,
    };
  }

  for (const [docPath, docObj] of Object.entries(snapshot.singletons || {})) {
    if (!ALLOWED_SINGLETON_DOCS.includes(docPath) || !docObj) continue;
    const docRef = db.doc(docPath);
    const snap = await docRef.get();
    if (!snap.exists) {
      batch.set(docRef, deserializeFirestoreValue(docObj.data, TimestampClass));
      opsInBatch++;
      stats.created++;
      stats.perCollection[docPath] = { created: 1, updated: 0, unchanged: 0 };
    } else if (JSON.stringify(serializeFirestoreValue(snap.data())) === JSON.stringify(docObj.data)) {
      stats.unchanged++;
      stats.perCollection[docPath] = { created: 0, updated: 0, unchanged: 1 };
    } else {
      batch.set(docRef, deserializeFirestoreValue(docObj.data, TimestampClass));
      opsInBatch++;
      stats.updated++;
      stats.perCollection[docPath] = { created: 0, updated: 1, unchanged: 0 };
    }
    await commitIfNeeded();
  }

  await commitIfNeeded(true);
  return stats;
}

/**
 * Verifica en Firestore Emulator que todos los documentos e IDs importados existan tras la carga.
 */
export async function verifyImportedFirestore({ db, snapshot }) {
  const missing = [];
  const verifiedCounts = {};

  for (const [colName, docs] of Object.entries(snapshot.firestoreData || {})) {
    const snap = await db.collection(colName).get();
    const presentIds = new Set(snap.docs.map((d) => d.id));
    verifiedCounts[colName] = snap.size;
    for (const item of docs) {
      if (!presentIds.has(item.id)) {
        missing.push(`${colName}/${item.id}`);
      }
    }
  }

  for (const [docPath, docObj] of Object.entries(snapshot.singletons || {})) {
    if (!docObj) continue;
    const snap = await db.doc(docPath).get();
    verifiedCounts[docPath] = snap.exists ? 1 : 0;
    if (!snap.exists) {
      missing.push(docPath);
    }
  }

  return {
    passed: missing.length === 0,
    missing,
    verifiedCounts,
  };
}

/**
 * Crea un usuario sintético en Auth Emulator con contraseña aleatoria en memoria (nunca persistida en logs)
 * y asigna Custom Claims sintéticos de prueba.
 */
export async function ensureSyntheticAuthUser({
  auth,
  email = 'snapshot.admin@cecati122.local',
  adminLevel = 'owner',
}) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized.endsWith('.local')) {
    throw new Error('❌ [FAIL-CLOSED] Los usuarios sintéticos de prueba deben usar dominio reservado .local.');
  }
  if (adminLevel !== 'owner' && adminLevel !== 'backup') {
    throw new Error('❌ adminLevel sintético inválido.');
  }

  const generatedPassword = crypto.randomBytes(18).toString('base64url');
  let userRecord;
  let created = false;

  try {
    userRecord = await auth.getUserByEmail(normalized);
  } catch (err) {
    if (err?.code === 'auth/user-not-found') {
      userRecord = await auth.createUser({
        email: normalized,
        password: generatedPassword,
        emailVerified: true,
        disabled: false,
      });
      created = true;
    } else {
      throw err;
    }
  }

  await auth.setCustomUserClaims(userRecord.uid, {
    admin: true,
    adminLevel,
  });

  return {
    created,
    uid: userRecord.uid,
    email: userRecord.email,
    adminLevel,
  };
}

/**
 * Genera y guarda un reporte local libre de PII, contraseñas o secretos bajo .tmp/snapshots/reports/.
 */
export function buildAndWriteImportReport({
  snapshot,
  envConfig,
  importStats,
  verification,
  syntheticAuth = null,
  reportDir = path.join(DEFAULT_SNAPSHOT_ROOT, 'reports'),
}) {
  const safeReportDir = assertSafeSnapshotPath(reportDir);
  fs.mkdirSync(safeReportDir, { recursive: true, mode: 0o700 });

  const report = {
    importedAt: new Date().toISOString(),
    snapshotExportedAt: snapshot.manifest.exportedAt,
    sanitizationVersion: snapshot.manifest.sanitizationVersion,
    targetMode: envConfig.target,
    projectId: envConfig.projectId,
    emulators: {
      auth: envConfig.auth.address,
      firestore: envConfig.firestore.address,
      storage: envConfig.storage.address,
    },
    collectionsProcessed: importStats.collectionsProcessed,
    stats: {
      created: importStats.created,
      updated: importStats.updated,
      unchanged: importStats.unchanged,
      deletedLocal: importStats.deletedLocal,
      preservedLocal: importStats.preservedLocal,
      perCollection: importStats.perCollection,
    },
    verification,
    syntheticAuth: syntheticAuth
      ? { created: syntheticAuth.created, uid: syntheticAuth.uid, email: syntheticAuth.email, adminLevel: syntheticAuth.adminLevel }
      : null,
    warnings: snapshot.manifest.warnings || [],
  };

  const fileName = `import-report-${Date.now()}.json`;
  const reportPath = path.join(safeReportDir, fileName);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { encoding: 'utf8', mode: 0o600 });

  return { report, reportPath };
}
