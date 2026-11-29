import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  validateEmulatorEnv,
  assertEmulatorsReachable,
  EMULATOR_PROJECT_ID,
} from '../scripts/bootstrap/validateEmulatorEnv.mjs';
import {
  runOwnerBootstrap,
  BOOTSTRAP_DOC_PATH,
  ADMIN_USERS_COLLECTION,
  ADMIN_AUDIT_COLLECTION,
  BOOTSTRAP_STATES,
} from '../scripts/bootstrap/ownerBootstrap.mjs';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

async function clearAuthEmulator() {
  const res = await fetch(
    `http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`No se pudo limpiar Auth Emulator (${res.status})`);
  }
}

async function clearFirestoreEmulator() {
  const res = await fetch(
    `http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`No se pudo limpiar Firestore Emulator (${res.status})`);
  }
}

let app;
let auth;
let db;

before(async () => {
  const envConfig = validateEmulatorEnv({
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
  });
  await assertEmulatorsReachable(envConfig);

  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;

  app = initializeApp({ projectId: EMULATOR_PROJECT_ID }, `bootstrap-test-${Date.now()}`);
  auth = getAuth(app);
  db = getFirestore(app);
});

after(async () => {
  if (app) {
    await deleteApp(app).catch(() => {});
  }
});

beforeEach(async () => {
  await clearAuthEmulator();
  await clearFirestoreEmulator();
});

test('1. Usuario propietario existente, habilitado y verificado: bootstrap exitoso', async () => {
  const created = await auth.createUser({
    email: 'owner.synthetic@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
    disabled: false,
  });

  const result = await runOwnerBootstrap({
    auth,
    db,
    ownerEmail: 'owner.synthetic@cecati122.local',
  });

  assert.equal(result.status, BOOTSTRAP_STATES.COMPLETED);
  assert.equal(result.idempotent, false);
  assert.equal(result.uid, created.uid);

  const reloaded = await auth.getUser(created.uid);
  assert.deepEqual(reloaded.customClaims, { admin: true, adminLevel: 'owner' });

  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.exists, true);
  assert.equal(bootstrapSnap.data().status, 'completed');
  assert.equal(bootstrapSnap.data().ownerUid, created.uid);

  const adminUserSnap = await db.collection(ADMIN_USERS_COLLECTION).doc(created.uid).get();
  assert.equal(adminUserSnap.exists, true);
  assert.equal(adminUserSnap.data().adminLevel, 'owner');
  assert.equal(adminUserSnap.data().status, 'active');
  assert.ok(adminUserSnap.data().createdAt);
  assert.ok(adminUserSnap.data().updatedAt);

  const auditSnap = await db.collection(ADMIN_AUDIT_COLLECTION).get();
  assert.equal(auditSnap.size, 1);
  assert.equal(auditSnap.docs[0].id, `bootstrap-owner-${created.uid}`);
  assert.equal(auditSnap.docs[0].data().action, 'OWNER_BOOTSTRAP');
  assert.equal(auditSnap.docs[0].data().targetUid, created.uid);
});

test('2. Usuario inexistente: rechazo sin escrituras', async () => {
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'missing.owner@cecati122.local' }),
    /Usuario propietario no encontrado/
  );
  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.exists, false);
});

test('3. Usuario con correo no verificado: rechazo', async () => {
  await auth.createUser({
    email: 'unverified.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: false,
  });

  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'unverified.owner@cecati122.local' }),
    /no está verificado/
  );
  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.exists, false);
});

test('4. Usuario deshabilitado: rechazo', async () => {
  await auth.createUser({
    email: 'disabled.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
    disabled: true,
  });

  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'disabled.owner@cecati122.local' }),
    /está deshabilitado/
  );
  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.exists, false);
});

test('5. Existencia de otro propietario (secuencial): rechazo por conflicto', async () => {
  const first = await auth.createUser({
    email: 'first.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await runOwnerBootstrap({ auth, db, ownerEmail: 'first.owner@cecati122.local' });

  const second = await auth.createUser({
    email: 'second.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });

  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'second.owner@cecati122.local' }),
    /Conflicto: ya existe otro propietario/
  );

  const secondReloaded = await auth.getUser(second.uid);
  assert.equal(secondReloaded.customClaims, undefined);
  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.data().ownerUid, first.uid);
});

test('6. P1 Concurrencia Caso A: mismo propietario en paralelo es consistente e idempotente', async () => {
  const user = await auth.createUser({
    email: 'concurrent.same@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });

  const results = await Promise.all([
    runOwnerBootstrap({ auth, db, ownerEmail: 'concurrent.same@cecati122.local' }),
    runOwnerBootstrap({ auth, db, ownerEmail: 'concurrent.same@cecati122.local' }),
  ]);

  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.status === BOOTSTRAP_STATES.COMPLETED && r.uid === user.uid));

  const adminUsersSnap = await db.collection(ADMIN_USERS_COLLECTION).get();
  assert.equal(adminUsersSnap.size, 1);
  assert.equal(adminUsersSnap.docs[0].id, user.uid);

  const auditSnap = await db.collection(ADMIN_AUDIT_COLLECTION).get();
  assert.equal(auditSnap.size, 1);
  assert.equal(auditSnap.docs[0].id, `bootstrap-owner-${user.uid}`);

  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.data().status, BOOTSTRAP_STATES.COMPLETED);
  assert.equal(bootstrapSnap.data().ownerUid, user.uid);
});

test('7. P1 Concurrencia Caso B: dos propietarios distintos simultáneos -> solo 1 gana y el otro falla', async () => {
  const alpha = await auth.createUser({
    email: 'owner.alpha@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  const beta = await auth.createUser({
    email: 'owner.beta@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });

  const settled = await Promise.allSettled([
    runOwnerBootstrap({ auth, db, ownerEmail: 'owner.alpha@cecati122.local' }),
    runOwnerBootstrap({ auth, db, ownerEmail: 'owner.beta@cecati122.local' }),
  ]);

  const fulfilled = settled.filter((s) => s.status === 'fulfilled');
  const rejected = settled.filter((s) => s.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(String(rejected[0].reason?.message || rejected[0].reason), /Conflicto: ya existe otro propietario/);

  const winnerUid = fulfilled[0].value.uid;
  const loserUid = winnerUid === alpha.uid ? beta.uid : alpha.uid;

  const winnerUser = await auth.getUser(winnerUid);
  const loserUser = await auth.getUser(loserUid);
  assert.deepEqual(winnerUser.customClaims, { admin: true, adminLevel: 'owner' });
  assert.equal(loserUser.customClaims, undefined);

  const bootstrapSnap = await db.doc(BOOTSTRAP_DOC_PATH).get();
  assert.equal(bootstrapSnap.data().ownerUid, winnerUid);
  assert.equal(bootstrapSnap.data().status, BOOTSTRAP_STATES.COMPLETED);

  const adminUsersSnap = await db.collection(ADMIN_USERS_COLLECTION).get();
  assert.equal(adminUsersSnap.size, 1);
  assert.equal(adminUsersSnap.docs[0].id, winnerUid);

  const auditSnap = await db.collection(ADMIN_AUDIT_COLLECTION).get();
  assert.equal(auditSnap.size, 1);
});

test('8. P2 Claims previos ajenos al sistema se conservan intactos', async () => {
  const user = await auth.createUser({
    email: 'claims.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(user.uid, { department: 'vinculacion', legacyFlag: 42 });

  await runOwnerBootstrap({ auth, db, ownerEmail: 'claims.owner@cecati122.local' });

  const reloaded = await auth.getUser(user.uid);
  assert.deepEqual(reloaded.customClaims, {
    department: 'vinculacion',
    legacyFlag: 42,
    admin: true,
    adminLevel: 'owner',
  });
});

test('9. P2 Rechaza claims contradictorios y no promueve backup a owner', async () => {
  const backupUser = await auth.createUser({
    email: 'backup.user@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(backupUser.uid, { admin: true, adminLevel: 'backup', team: 'control' });

  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'backup.user@cecati122.local' }),
    /adminLevel="backup"/
  );
  assert.deepEqual((await auth.getUser(backupUser.uid)).customClaims, {
    admin: true,
    adminLevel: 'backup',
    team: 'control',
  });
  assert.equal((await db.doc(BOOTSTRAP_DOC_PATH).get()).exists, false);

  const unknownLevel = await auth.createUser({
    email: 'unknown.level@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(unknownLevel.uid, { admin: true, adminLevel: 'superadmin' });
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'unknown.level@cecati122.local' }),
    /Claims contradictorios/
  );

  const missingAdminBool = await auth.createUser({
    email: 'missing.bool@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(missingAdminBool.uid, { adminLevel: 'owner' });
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'missing.bool@cecati122.local' }),
    /adminLevel="owner" sin admin=true/
  );

  const falseAdminBool = await auth.createUser({
    email: 'false.bool@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(falseAdminBool.uid, { admin: false, adminLevel: 'owner' });
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'false.bool@cecati122.local' }),
    /adminLevel="owner" sin admin=true/
  );
});

test('10. Ejecución repetida: idempotente, no duplica registros ni altera createdAt', async () => {
  const user = await auth.createUser({
    email: 'repeat.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });

  const firstRun = await runOwnerBootstrap({ auth, db, ownerEmail: 'repeat.owner@cecati122.local' });
  assert.equal(firstRun.idempotent, false);

  const adminBefore = (await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).get()).data();
  const secondRun = await runOwnerBootstrap({ auth, db, ownerEmail: 'repeat.owner@cecati122.local' });
  assert.equal(secondRun.status, 'completed');
  assert.equal(secondRun.idempotent, true);

  const adminAfter = (await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).get()).data();
  assert.equal(adminAfter.createdAt, adminBefore.createdAt);

  const auditSnap = await db.collection(ADMIN_AUDIT_COLLECTION).get();
  assert.equal(auditSnap.size, 1);
});

test('11. P4 Recuperación en los 4 puntos de fallo: reserva, claims, adminUsers y post-auditoría', async () => {
  const user = await auth.createUser({
    email: 'recover.all@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  await auth.setCustomUserClaims(user.uid, { customTag: 'keep-me' });

  // 11.1 Fallo después de reservar UID
  await assert.rejects(
    () =>
      runOwnerBootstrap({
        auth,
        db,
        ownerEmail: 'recover.all@cecati122.local',
        hooks: { afterReservation: () => { throw new Error('Fallo tras reserva'); } },
      }),
    /Fallo tras reserva/
  );
  assert.equal((await db.doc(BOOTSTRAP_DOC_PATH).get()).data().status, BOOTSTRAP_STATES.PENDING);

  // 11.2 Fallo después de asignar claims
  await assert.rejects(
    () =>
      runOwnerBootstrap({
        auth,
        db,
        ownerEmail: 'recover.all@cecati122.local',
        hooks: { afterClaimsAssigned: () => { throw new Error('Fallo tras claims'); } },
      }),
    /Fallo tras claims/
  );
  assert.equal((await db.doc(BOOTSTRAP_DOC_PATH).get()).data().status, BOOTSTRAP_STATES.CLAIMS_ASSIGNED);

  // 11.3 Fallo después de escribir /adminUsers/{uid}
  await assert.rejects(
    () =>
      runOwnerBootstrap({
        auth,
        db,
        ownerEmail: 'recover.all@cecati122.local',
        hooks: { afterAdminUserWrite: () => { throw new Error('Fallo tras adminUsers'); } },
      }),
    /Fallo tras adminUsers/
  );
  const createdAtAfterStep3 = (await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).get()).data().createdAt;
  assert.ok(createdAtAfterStep3);

  // 11.4 Fallo después de escribir auditoría y antes de marcar completed
  await assert.rejects(
    () =>
      runOwnerBootstrap({
        auth,
        db,
        ownerEmail: 'recover.all@cecati122.local',
        hooks: { afterAuditWrite: () => { throw new Error('Fallo post-auditoría'); } },
      }),
    /Fallo post-auditoría/
  );
  assert.equal((await db.collection(ADMIN_AUDIT_COLLECTION).get()).size, 1);
  assert.equal((await db.doc(BOOTSTRAP_DOC_PATH).get()).data().status, BOOTSTRAP_STATES.CLAIMS_ASSIGNED);

  // 11.5 Reejecución final: completa sin duplicar ni alterar createdAt ni claims ajenos
  const finalRun = await runOwnerBootstrap({ auth, db, ownerEmail: 'recover.all@cecati122.local' });
  assert.equal(finalRun.status, BOOTSTRAP_STATES.COMPLETED);
  assert.equal((await db.collection(ADMIN_AUDIT_COLLECTION).get()).size, 1);
  assert.equal(
    (await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).get()).data().createdAt,
    createdAtAfterStep3
  );
  assert.deepEqual((await auth.getUser(user.uid)).customClaims, {
    customTag: 'keep-me',
    admin: true,
    adminLevel: 'owner',
  });
});

test('12. P3 Consistencia del estado completed (recuperación segura vs bloqueo manual)', async () => {
  const user = await auth.createUser({
    email: 'consistency.owner@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });
  const other = await auth.createUser({
    email: 'other.user@cecati122.local',
    password: 'SyntheticPassword123!',
    emailVerified: true,
  });

  await runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' });

  // A) completed con UID diferente -> conflicto
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'other.user@cecati122.local' }),
    /Conflicto: ya existe otro propietario/
  );
  assert.equal((await auth.getUser(other.uid)).customClaims, undefined);

  // B) adminUsers/{uid} ausente -> recuperación segura
  await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).delete();
  const recoveredDoc = await runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' });
  assert.equal(recoveredDoc.idempotent, false);
  assert.equal(recoveredDoc.recovered, true);
  assert.equal((await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).get()).exists, true);

  // C) auditoría ausente -> recuperación segura
  await db.collection(ADMIN_AUDIT_COLLECTION).doc(`bootstrap-owner-${user.uid}`).delete();
  const recoveredAudit = await runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' });
  assert.equal(recoveredAudit.idempotent, false);
  assert.equal(recoveredAudit.recovered, true);
  assert.equal((await db.collection(ADMIN_AUDIT_COLLECTION).doc(`bootstrap-owner-${user.uid}`).get()).exists, true);

  // D) adminLevel incorrecto -> detenerse con error explícito
  await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).set({ adminLevel: 'backup' }, { merge: true });
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' }),
    /Estado inconsistente en completed.*adminLevel="backup"/
  );

  // E) status disabled -> detenerse con error explícito
  await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).set({ adminLevel: 'owner', status: 'disabled' }, { merge: true });
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' }),
    /Estado inconsistente en completed.*status="disabled"/
  );

  // F) claims inconsistentes en Auth mientras completed -> detenerse con error explícito
  await db.collection(ADMIN_USERS_COLLECTION).doc(user.uid).set({ adminLevel: 'owner', status: 'active' }, { merge: true });
  await auth.setCustomUserClaims(user.uid, null);
  await assert.rejects(
    () => runOwnerBootstrap({ auth, db, ownerEmail: 'consistency.owner@cecati122.local' }),
    /Estado inconsistente en completed.*Custom Claims/
  );
});

test('13. Emuladores apagados, variables ausentes, host no local y entorno de producción: rechazo', async () => {
  const cfg = validateEmulatorEnv({
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:59998',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:59999',
  });
  await assert.rejects(() => assertEmulatorsReachable(cfg, 400), /no responde/);

  assert.throws(
    () => validateEmulatorEnv({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }),
    /FIREBASE_AUTH_EMULATOR_HOST es obligatoria/
  );
  assert.throws(
    () => validateEmulatorEnv({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }),
    /FIRESTORE_EMULATOR_HOST es obligatoria/
  );
  assert.throws(
    () =>
      validateEmulatorEnv({
        FIREBASE_AUTH_EMULATOR_HOST: 'identitytoolkit.googleapis.com:443',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    /Solo se permiten hosts locales/
  );
  assert.throws(
    () =>
      validateEmulatorEnv({
        NODE_ENV: 'production',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    /entorno de producción/
  );
  assert.throws(
    () =>
      validateEmulatorEnv({
        CF_PAGES: '1',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    /entorno de producción/
  );
  assert.throws(
    () =>
      validateEmulatorEnv({
        GOOGLE_APPLICATION_CREDENTIALS: 'serviceAccountKey.json',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    /GOOGLE_APPLICATION_CREDENTIALS/
  );
});
