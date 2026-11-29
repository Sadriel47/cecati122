import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeSnapshot,
  scanSnapshotPrivacyAndSecrets,
  assertSafeSnapshotPath,
  writeSanitizedSnapshotBundle,
} from '../scripts/data-snapshot/sanitizer.mjs';
import { verifySha256 } from '../scripts/data-snapshot/serializer.mjs';

function makeBaseRawSnapshot() {
  return {
    manifest: {
      schemaVersion: 1,
      sourceProjectId: 'cecati122-c7cfb',
      exportedAt: '2026-11-26T20:00:00.000Z',
      sanitized: false,
      storageAudit: { bucket: 'cecati122-c7cfb.appspot.com', state: 'does_not_exist', exists: false, objectCount: null },
    },
    firestoreData: {
      courses: [
        {
          id: 'curso-1',
          data: {
            title: 'Informática Aplicada',
            category: 'tecnologia',
            specialtyId: 'spec-1',
            status: 'active',
            instructor: 'Profr. Demo',
            image: 'https://images.unsplash.com/photo-123?q=80',
            createdAt: { __type: 'Timestamp', seconds: 1700000000, nanoseconds: 0 },
          },
        },
      ],
      posts: [
        {
          id: 'post-1',
          data: {
            title: 'Inicio de inscripciones',
            slug: 'inicio-de-inscripciones',
            status: 'published',
            author: 'Dirección CECATI 122',
            featuredImage: '/assets/img/hero.jpg',
            createdAt: { __type: 'Timestamp', seconds: 1700000100, nanoseconds: 0 },
          },
        },
      ],
      testimonials: [
        {
          id: 'test-1',
          data: {
            studentName: 'Nombre Sintético Original',
            comment: 'Excelente capacitación técnica para el trabajo.',
            status: 'published',
            avatar: '/assets/img/testimonial-profile-1.png',
          },
        },
      ],
      preRegistrations: [
        {
          id: 'reg-1',
          data: {
            fullName: 'Persona Sintética Uno',
            phone: '5551234567',
            email: 'persona.uno@gmail.com',
            courseId: 'curso-1',
            courseTitle: 'Informática Aplicada',
            status: 'PENDIENTE',
            createdAt: { __type: 'Timestamp', seconds: 1700000200, nanoseconds: 0 },
          },
        },
        {
          id: 'reg-2',
          data: {
            fullName: 'Persona Sintética Dos',
            phone: '5559876543',
            email: '',
            courseId: 'curso-1',
            courseTitle: 'Informática Aplicada',
            status: 'CONTACTADO',
            createdAt: { __type: 'Timestamp', seconds: 1700000300, nanoseconds: 0 },
          },
        },
      ],
      categories: [{ id: 'tecnologia', data: { name: 'Tecnología', active: true, order: 1 } }],
      specialties: [{ id: 'spec-1', data: { categoryId: 'tecnologia', name: 'Informática', active: true, order: 1 } }],
    },
    singletons: {
      'settings/contact': {
        id: 'contact',
        path: 'settings/contact',
        data: {
          whatsapp: '4429998888',
          phone: '+52 442 999 8888',
          email: 'real.contacto@dgcft.sems.gob.mx',
          bankName: 'BANORTE',
          bankAccountHolder: 'CECATI 122',
          bankAccountNumber: '1056897860',
          bankClabe: '072680010568978601',
        },
      },
    },
    storageObjects: [],
  };
}

test('1, 2, 3, 8, 9, 10, 12. Sanitización completa, preservación de IDs/Timestamp/relaciones y SHA-256', () => {
  const raw = makeBaseRawSnapshot();
  const clean = sanitizeSnapshot(raw);

  assert.equal(clean.manifest.sanitized, true);
  assert.equal(clean.manifest.privacyScan.passed, true);
  assert.equal(clean.manifest.referenceValidation.passed, true);

  // preRegistrations
  const r1 = clean.firestoreData.preRegistrations[0];
  assert.equal(r1.id, 'reg-1');
  assert.equal(r1.data.fullName, 'Aspirante Prueba 1');
  assert.match(r1.data.phone, /^[0-9]{10}$/);
  assert.equal(r1.data.email, 'aspirante1@ejemplo.local');
  assert.equal(r1.data.courseId, 'curso-1');
  assert.deepEqual(r1.data.createdAt, { __type: 'Timestamp', seconds: 1700000200, nanoseconds: 0 });

  const r2 = clean.firestoreData.preRegistrations[1];
  assert.equal(r2.data.email, '');

  // testimonials
  const t1 = clean.firestoreData.testimonials[0];
  assert.equal(t1.data.studentName, 'Egresado Prueba 1');
  assert.equal(t1.data.avatar, '/assets/img/testimonial-profile-1.png');

  // settings/contact
  const cfg = clean.singletons['settings/contact'].data;
  assert.equal(cfg.whatsapp, '4420000000');
  assert.equal(cfg.email, 'pruebas@cecati122.local');
  assert.equal(cfg.bankAccountNumber, '0000000000');
  assert.equal(cfg.bankClabe, '000000000000000000');

  // SHA-256
  assert.equal(
    verifySha256(JSON.stringify(clean.firestoreData.courses), clean.manifest.hashes['firestore/courses.json']),
    true
  );
});

test('4, 5, 6, 7, 13, 17. Detección de PII incrustada, tokens Storage, JWT y secretos sin revelar valores', () => {
  // PII en campo desconocido (curso) -> bloqueado sin marcar sanitized: true
  const rawPii = makeBaseRawSnapshot();
  rawPii.firestoreData.courses[0].data.extraNotes = 'Contactar a alguien@gmail.com';
  assert.throws(() => sanitizeSnapshot(rawPii), (err) => !err.message.includes('alguien@gmail.com') && /real_email/.test(err.message));

  // Token Firebase Storage en URL externa o metadata -> detectado
  const rawToken = makeBaseRawSnapshot();
  rawToken.firestoreData.courses[0].data.extraLink = 'https://ejemplo.com/img.jpg?token=abc-secret-123';
  const scanToken = scanSnapshotPrivacyAndSecrets(rawToken);
  assert.equal(scanToken.passed, false);
  assert.ok(scanToken.findings.some((f) => f.kind === 'sensitive_url_param'));

  // JWT y clave privada -> detectados sin imprimir el secreto
  const rawJwt = makeBaseRawSnapshot();
  rawJwt.firestoreData.posts[0].data.debugHeader = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.signaturepart123';
  const scanJwt = scanSnapshotPrivacyAndSecrets(rawJwt);
  assert.equal(scanJwt.passed, false);
  assert.ok(scanJwt.findings.some((f) => f.kind === 'jwt_token'));

  const rawKey = makeBaseRawSnapshot();
  rawKey.firestoreData.posts[0].data.pem = '-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----';
  assert.throws(() => sanitizeSnapshot(rawKey), /private_key/);
});

test('11. Rechazo de referencias rotas críticas (especialidad inexistente o Storage faltante)', () => {
  const brokenSpec = makeBaseRawSnapshot();
  brokenSpec.firestoreData.courses[0].data.specialtyId = 'spec-inexistente';
  assert.throws(() => sanitizeSnapshot(brokenSpec), /broken_specialty_ref/);

  const brokenStorage = makeBaseRawSnapshot();
  brokenStorage.firestoreData.courses[0].data.image =
    'https://firebasestorage.googleapis.com/v0/b/cecati122-c7cfb.appspot.com/o/courses%2Fmissing.jpg';
  assert.throws(() => sanitizeSnapshot(brokenStorage), /broken_storage_ref/);
});

test('14, 15, 16. Entrada inmutable, rutas restringidas a .tmp/snapshots/ e idempotencia', () => {
  const raw = makeBaseRawSnapshot();
  const snapshotCopyBefore = JSON.stringify(raw);

  const clean1 = sanitizeSnapshot(raw);
  assert.equal(JSON.stringify(raw), snapshotCopyBefore);

  // Idempotencia: sanitizar la salida vuelve a producir exactamente los mismos datos y hashes
  const clean2 = sanitizeSnapshot(clean1);
  assert.deepEqual(clean2.firestoreData, clean1.firestoreData);
  assert.deepEqual(clean2.singletons, clean1.singletons);
  assert.deepEqual(clean2.manifest.hashes, clean1.manifest.hashes);

  // Rechazo de rutas fuera de .tmp/snapshots/ o traversal
  assert.throws(() => assertSafeSnapshotPath('src/snapshot'), /debe estar dentro de/);
  assert.throws(() => assertSafeSnapshotPath('.tmp/snapshots/../evil'), /Traversal/);

  // Escritura sintética segura y sin sobrescribir entrada
  const inDir = path.resolve('.tmp/snapshots/test-raw-synth');
  const outDir = path.resolve('.tmp/snapshots/test-clean-synth');
  assert.throws(() => writeSanitizedSnapshotBundle(clean1, inDir, inDir), /no puede sobrescribir/);

  const writtenDir = writeSanitizedSnapshotBundle(clean1, outDir, inDir);
  assert.equal(fs.existsSync(path.join(writtenDir, 'manifest.json')), true);
  fs.rmSync(outDir, { recursive: true, force: true });
});
