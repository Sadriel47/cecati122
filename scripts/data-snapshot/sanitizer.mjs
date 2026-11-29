import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SNAPSHOT_ROOT } from './config.mjs';
import { classifyImageReference, sha256Hex, stripDownloadTokens } from './serializer.mjs';

export const SANITIZATION_VERSION = '1.0.0';

const SYNTHETIC_ALLOWED_EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.local$/i;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_10_RE = /(?<!\d)(?:\+?52[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})(?!\d)/g;
const CLABE_18_RE = /(?<!\d)\d{18}(?!\d)/g;
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const PRIVATE_KEY_RE = /-----BEGIN\s+(?:RSA\s+|EC\s+)?PRIVATE\s+KEY-----/;
const GOOGLE_API_KEY_RE = /AIza[0-9A-Za-z_-]{35}/;
const SENSITIVE_URL_PARAM_RE = /[?&](?:token|access_token|api_key|key|signature|x-goog-signature)=/i;

function isSyntheticPhoneDigits(digits) {
  return /^442000\d{4}$/.test(digits) || /^0{10}$/.test(digits);
}

function isSyntheticClabe(clabe) {
  return /^0{18}$/.test(clabe);
}

function scrubTextPii(text) {
  if (typeof text !== 'string') return text;
  let scrubbed = text.replace(EMAIL_RE, (m) => (SYNTHETIC_ALLOWED_EMAIL_RE.test(m) ? m : '[correo-anonimizado]'));
  scrubbed = scrubbed.replace(PHONE_10_RE, (m) => {
    const digits = m.replace(/\D/g, '').slice(-10);
    return isSyntheticPhoneDigits(digits) ? m : '[telefono-anonimizado]';
  });
  return scrubbed;
}

/**
 * Anonimiza una colección completa sin mutar los objetos de entrada.
 * @param {string} collectionName
 * @param {Array<{ id: string, data: Record<string, unknown> }>} docs
 * @returns {Array<{ id: string, data: Record<string, unknown> }>}
 */
export function sanitizeCollection(collectionName, docs = []) {
  const cloned = structuredClone(docs);

  if (collectionName === 'preRegistrations') {
    return cloned.map((docItem, idx) => {
      const n = idx + 1;
      const d = docItem.data || {};
      const hasOriginalEmail = typeof d.email === 'string' && d.email.trim().length > 0;
      const cleanData = {
        fullName: `Aspirante Prueba ${n}`,
        phone: `442000${String(n).padStart(4, '0')}`,
        email: hasOriginalEmail ? `aspirante${n}@ejemplo.local` : '',
        courseId: typeof d.courseId === 'string' ? d.courseId : '',
        courseTitle: scrubTextPii(typeof d.courseTitle === 'string' ? d.courseTitle : ''),
        status: typeof d.status === 'string' ? d.status : 'PENDIENTE',
        createdAt: d.createdAt,
      };
      if (d.updatedAt !== undefined) {
        cleanData.updatedAt = d.updatedAt;
      }
      return { id: docItem.id, data: cleanData };
    });
  }

  if (collectionName === 'testimonials') {
    return cloned.map((docItem, idx) => {
      const n = idx + 1;
      const d = docItem.data || {};
      const imgRef = classifyImageReference(d.avatar || d.avatarUrl || '');
      const sanitizedAvatar =
        imgRef.kind === 'local_asset' ? imgRef.sanitizedRef : '/assets/img/testimonial-profile-1.png';

      const out = {
        ...d,
        studentName: `Egresado Prueba ${n}`,
        avatar: sanitizedAvatar,
      };
      if (out.avatarUrl !== undefined) delete out.avatarUrl;
      if (typeof out.comment === 'string') out.comment = scrubTextPii(out.comment);
      if (typeof out.title === 'string') out.title = scrubTextPii(out.title);
      if (typeof out.roleOrCourse === 'string') out.roleOrCourse = scrubTextPii(out.roleOrCourse);
      return { id: docItem.id, data: out };
    });
  }

  return cloned.map((docItem) => {
    const d = docItem.data || {};
    const out = { ...d };

    for (const imgField of ['image', 'featuredImage', 'imageUrl']) {
      if (typeof out[imgField] === 'string' && out[imgField].trim()) {
        out[imgField] = stripDownloadTokens(out[imgField].trim());
      }
    }

    if (typeof out.author === 'string' && EMAIL_RE.test(out.author)) {
      out.author = 'Dirección CECATI 122';
    }
    if (typeof out.instructor === 'string' && EMAIL_RE.test(out.instructor)) {
      out.instructor = 'Instructor CECATI 122';
    }

    for (const textField of ['description', 'content', 'excerpt', 'profile', 'requirements']) {
      if (typeof out[textField] === 'string') {
        out[textField] = scrubTextPii(out[textField]);
      }
    }

    return { id: docItem.id, data: out };
  });
}

/**
 * Sanitiza un documento singleton (ej. settings/contact) preservando todos sus campos funcionales.
 * @param {string} docPath
 * @param {{ id: string, path: string, data: Record<string, unknown> } | null} singletonDoc
 */
export function sanitizeSingletonDoc(docPath, singletonDoc) {
  if (!singletonDoc) return null;
  const cloned = structuredClone(singletonDoc);
  const d = cloned.data || {};

  if (docPath === 'settings/contact') {
    const sanitized = {
      ...d,
      whatsapp: '4420000000',
      phone: '+52 442 000 0000',
      email: 'pruebas@cecati122.local',
      address: 'Av. Carranza 22 (Pruebas), Tequisquiapan, Qro.',
      bankName: 'BANCO_PRUEBAS',
      bankAccountHolder: 'CECATI 122 PRUEBAS',
      bankAccountNumber: '0000000000',
      bankClabe: '000000000000000000',
    };
    for (const socialField of ['facebook', 'instagram', 'youtube', 'tiktok']) {
      if (typeof sanitized[socialField] === 'string') {
        sanitized[socialField] = stripDownloadTokens(sanitized[socialField]);
      }
    }
    return { id: cloned.id, path: cloned.path, data: sanitized };
  }

  return cloned;
}

/**
 * Escáner recursivo de PII, tokens y secretos. Nunca incluye el valor sensible en el reporte.
 * @param {unknown} node
 * @param {{ file: string, collection: string, docId: string, field: string }} ctx
 * @param {Array<{ file: string, collection: string, docId: string, field: string, kind: string }>} findings
 */
function scanValueRecursive(node, ctx, findings) {
  if (node === null || node === undefined) return;

  if (Array.isArray(node)) {
    node.forEach((item, idx) => scanValueRecursive(item, { ...ctx, field: `${ctx.field}[${idx}]` }, findings));
    return;
  }

  if (typeof node === 'object') {
    if (node.__type === 'Timestamp') return;
    for (const [k, v] of Object.entries(node)) {
      const nextField = ctx.field ? `${ctx.field}.${k}` : k;
      scanValueRecursive(v, { ...ctx, field: nextField }, findings);
    }
    return;
  }

  if (typeof node !== 'string') return;
  const val = node;

  if (PRIVATE_KEY_RE.test(val)) {
    findings.push({ ...ctx, kind: 'private_key' });
  }
  if (JWT_RE.test(val)) {
    findings.push({ ...ctx, kind: 'jwt_token' });
  }
  if (GOOGLE_API_KEY_RE.test(val)) {
    findings.push({ ...ctx, kind: 'api_key_secret' });
  }
  if (SENSITIVE_URL_PARAM_RE.test(val)) {
    findings.push({ ...ctx, kind: 'sensitive_url_param' });
  }

  const emails = val.match(EMAIL_RE) || [];
  for (const em of emails) {
    if (!SYNTHETIC_ALLOWED_EMAIL_RE.test(em)) {
      findings.push({ ...ctx, kind: 'real_email' });
      break;
    }
  }

  const clabes = val.match(CLABE_18_RE) || [];
  for (const c of clabes) {
    if (!isSyntheticClabe(c)) {
      findings.push({ ...ctx, kind: 'bank_clabe' });
      break;
    }
  }

  const isHttpImageUrlField =
    ['image', 'featuredImage', 'imageUrl', 'avatar'].includes(ctx.field) &&
    /^https?:\/\/[^\s]+$/i.test(val) &&
    !/wa\.me|whatsapp/i.test(val);

  if (!isHttpImageUrlField) {
    const phones = val.match(PHONE_10_RE) || [];
    for (const ph of phones) {
      const digits = ph.replace(/\D/g, '').slice(-10);
      if (!isSyntheticPhoneDigits(digits)) {
        findings.push({ ...ctx, kind: 'real_phone' });
        break;
      }
    }
  }
}

/**
 * Ejecuta el escáner de privacidad y secretos sobre todo el snapshot sanitizado.
 * @returns {{ passed: boolean, findingsCount: number, findings: Array<object> }}
 */
export function scanSnapshotPrivacyAndSecrets(snapshot) {
  const findings = [];

  for (const [colName, docs] of Object.entries(snapshot.firestoreData || {})) {
    for (const d of docs) {
      scanValueRecursive(
        d.data,
        { file: `firestore/${colName}.json`, collection: colName, docId: d.id, field: '' },
        findings
      );
    }
  }

  for (const [docPath, docObj] of Object.entries(snapshot.singletons || {})) {
    const file = `firestore/${docPath.replace('/', '_')}.json`;
    scanValueRecursive(docObj?.data, { file, collection: docPath, docId: docObj?.id || 'unknown', field: '' }, findings);
  }

  scanValueRecursive(
    snapshot.manifest,
    { file: 'manifest.json', collection: '_manifest', docId: 'manifest', field: '' },
    findings
  );

  return {
    passed: findings.length === 0,
    findingsCount: findings.length,
    findings,
  };
}

/**
 * Valida integridad de IDs, Timestamps, relaciones de catálogo y referencias a Storage.
 */
export function validateSnapshotReferences(snapshot) {
  const errors = [];
  const warnings = [];
  const firestoreData = snapshot.firestoreData || {};

  // 1. IDs únicos por colección
  for (const [colName, docs] of Object.entries(firestoreData)) {
    const seen = new Set();
    for (const d of docs) {
      if (!d?.id || typeof d.id !== 'string' || !d.id.trim()) {
        errors.push({ collection: colName, docId: String(d?.id), kind: 'invalid_doc_id' });
      } else if (seen.has(d.id)) {
        errors.push({ collection: colName, docId: d.id, kind: 'duplicate_doc_id' });
      }
      seen.add(d.id);
    }
  }

  // 2. Validar teléfono sintético en preRegistrations conforme a Firestore Rules
  for (const reg of firestoreData.preRegistrations || []) {
    if (!reg.data?.phone || !/^[0-9]{10}$/.test(String(reg.data.phone))) {
      errors.push({ collection: 'preRegistrations', docId: reg.id, kind: 'invalid_synthetic_phone' });
    }
  }

  // 3. Relaciones entre cursos y especialidades
  const specialties = firestoreData.specialties || [];
  const specialtyIds = new Set(specialties.map((s) => s.id));
  for (const course of firestoreData.courses || []) {
    const specId = course.data?.specialtyId;
    if (specId) {
      if (specialties.length === 0) {
        warnings.push({ collection: 'courses', docId: course.id, kind: 'specialties_collection_empty' });
      } else if (!specialtyIds.has(specId)) {
        errors.push({ collection: 'courses', docId: course.id, kind: 'broken_specialty_ref' });
      }
    }
  }

  // 4. Referencias de imagen y Storage
  const storageObjects = new Set((snapshot.storageObjects || []).map((o) => o.name));
  const bucketExists = snapshot.manifest?.storageAudit?.exists === true;

  for (const colName of ['courses', 'posts', 'testimonials']) {
    for (const docItem of firestoreData[colName] || []) {
      const rawImg = docItem.data?.image || docItem.data?.featuredImage || docItem.data?.avatar || null;
      const classified = classifyImageReference(rawImg);
      if (classified.kind === 'firebase_storage') {
        if (!bucketExists || !classified.storagePath || !storageObjects.has(classified.storagePath)) {
          errors.push({ collection: colName, docId: docItem.id, kind: 'broken_storage_ref' });
        }
      }
    }
  }

  return {
    passed: errors.length === 0,
    errorsCount: errors.length,
    errors,
    warnings,
  };
}

/**
 * Sanitiza un snapshot completo de forma pura (sin mutar la entrada) y genera manifiesto SHA-256.
 */
export function sanitizeSnapshot(rawSnapshot) {
  if (!rawSnapshot || typeof rawSnapshot !== 'object' || !rawSnapshot.manifest) {
    throw new Error('❌ Snapshot de entrada inválido.');
  }

  const input = structuredClone(rawSnapshot);
  const sanitizedFirestore = {};
  const counts = {};
  const docIds = {};
  const hashes = {};

  for (const [colName, docs] of Object.entries(input.firestoreData || {})) {
    const cleanDocs = sanitizeCollection(colName, docs);
    sanitizedFirestore[colName] = cleanDocs;
    counts[colName] = cleanDocs.length;
    docIds[colName] = cleanDocs.map((d) => d.id);
    hashes[`firestore/${colName}.json`] = sha256Hex(JSON.stringify(cleanDocs));
  }

  const sanitizedSingletons = {};
  for (const [docPath, docObj] of Object.entries(input.singletons || {})) {
    const cleanSingleton = sanitizeSingletonDoc(docPath, docObj);
    sanitizedSingletons[docPath] = cleanSingleton;
    const safeKey = `firestore/${docPath.replace('/', '_')}.json`;
    hashes[safeKey] = sha256Hex(JSON.stringify(cleanSingleton));
  }

  const candidate = {
    manifest: {
      schemaVersion: input.manifest.schemaVersion || 1,
      sourceProjectId: input.manifest.sourceProjectId,
      exportedAt: input.manifest.exportedAt,
      sanitized: false,
      sanitizationVersion: SANITIZATION_VERSION,
      counts,
      docIds,
      files: Object.keys(hashes),
      hashes,
      storageAudit: input.manifest.storageAudit,
      integrityNote: 'SHA-256 verifica integridad del contenido, no autoría ni firma criptográfica.',
    },
    firestoreData: sanitizedFirestore,
    singletons: sanitizedSingletons,
    storageObjects: input.storageObjects || [],
  };

  const privacyScan = scanSnapshotPrivacyAndSecrets(candidate);
  if (!privacyScan.passed) {
    throw new Error(
      `❌ [FAIL-CLOSED] El escáner de privacidad detectó ${privacyScan.findingsCount} hallazgo(s) sin resolver: ` +
        privacyScan.findings.map((f) => `${f.collection}/${f.docId}:${f.field}(${f.kind})`).join(', ')
    );
  }

  const referenceValidation = validateSnapshotReferences(candidate);
  if (!referenceValidation.passed) {
    throw new Error(
      `❌ [FAIL-CLOSED] Validación de referencias fallida (${referenceValidation.errorsCount}): ` +
        referenceValidation.errors.map((e) => `${e.collection}/${e.docId}:${e.kind}`).join(', ')
    );
  }

  candidate.manifest.sanitized = true;
  candidate.manifest.privacyScan = { passed: true, findingsCount: 0 };
  candidate.manifest.referenceValidation = {
    passed: true,
    errorsCount: 0,
    warningsCount: referenceValidation.warnings.length,
  };
  candidate.manifest.warnings = referenceValidation.warnings;

  return candidate;
}

/**
 * Verifica que una ruta pertenezca estrictamente a .tmp/snapshots/ sin path traversal.
 */
export function assertSafeSnapshotPath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('❌ Ruta de snapshot inválida.');
  }
  if (targetPath.includes('..')) {
    throw new Error(`❌ [FAIL-CLOSED] Traversal no permitido en ruta de snapshot: "${targetPath}".`);
  }
  const resolvedRoot = path.resolve(DEFAULT_SNAPSHOT_ROOT);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`❌ [FAIL-CLOSED] La ruta "${resolvedTarget}" debe estar dentro de "${resolvedRoot}".`);
  }
  return resolvedTarget;
}

/**
 * Persiste el snapshot sanitizado en un directorio distinto al de entrada dentro de .tmp/snapshots/.
 */
export function writeSanitizedSnapshotBundle(sanitizedSnapshot, outputDir, inputDir = null) {
  if (!sanitizedSnapshot?.manifest?.sanitized) {
    throw new Error('❌ [FAIL-CLOSED] Prohibido escribir un snapshot sin manifest.sanitized === true.');
  }
  const safeOut = assertSafeSnapshotPath(outputDir);
  if (inputDir) {
    const safeIn = path.resolve(inputDir);
    if (safeOut === safeIn) {
      throw new Error('❌ [FAIL-CLOSED] La salida sanitizada no puede sobrescribir el snapshot de entrada.');
    }
  }

  fs.mkdirSync(path.join(safeOut, 'firestore'), { recursive: true, mode: 0o700 });

  for (const [colName, docs] of Object.entries(sanitizedSnapshot.firestoreData)) {
    fs.writeFileSync(
      path.join(safeOut, 'firestore', `${colName}.json`),
      JSON.stringify(docs, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  for (const [docPath, docObj] of Object.entries(sanitizedSnapshot.singletons)) {
    fs.writeFileSync(
      path.join(safeOut, 'firestore', `${docPath.replace('/', '_')}.json`),
      JSON.stringify(docObj, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  fs.writeFileSync(
    path.join(safeOut, 'manifest.json'),
    JSON.stringify(sanitizedSnapshot.manifest, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );

  return safeOut;
}
