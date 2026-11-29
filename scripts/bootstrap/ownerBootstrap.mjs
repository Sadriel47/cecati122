export const BOOTSTRAP_DOC_PATH = 'system/adminBootstrap';
export const ADMIN_USERS_COLLECTION = 'adminUsers';
export const ADMIN_AUDIT_COLLECTION = 'adminAuditLogs';

export const BOOTSTRAP_STATES = {
  PENDING: 'pending',
  CLAIMS_ASSIGNED: 'claims_assigned',
  COMPLETED: 'completed',
};

function hasOwnerClaims(customClaims) {
  return Boolean(customClaims && customClaims.admin === true && customClaims.adminLevel === 'owner');
}

/**
 * Valida que los claims existentes del usuario no contengan estados administrativos
 * contradictorios o de respaldo que impidan el bootstrap como propietario.
 * @param {Record<string, unknown> | undefined} customClaims
 */
function assertNoContradictoryAdminClaims(customClaims) {
  if (!customClaims || typeof customClaims !== 'object') {
    return;
  }

  const { admin, adminLevel } = customClaims;

  if (admin === undefined && adminLevel === undefined) {
    return;
  }

  if (admin === true && adminLevel === 'owner') {
    return;
  }

  if (admin === true && adminLevel === 'backup') {
    throw new Error(
      '❌ Claims contradictorios: el usuario ya tiene admin=true con adminLevel="backup". No se promueve automáticamente a propietario.'
    );
  }

  if (admin === true && adminLevel !== 'owner' && adminLevel !== 'backup') {
    throw new Error(
      `❌ Claims contradictorios: admin=true con adminLevel="${String(adminLevel)}" no permitido para bootstrap de propietario.`
    );
  }

  if (adminLevel === 'owner' && admin !== true) {
    throw new Error('❌ Claims contradictorios: adminLevel="owner" sin admin=true.');
  }

  throw new Error(
    `❌ Claims administrativos contradictorios o desconocidos (admin=${String(admin)}, adminLevel=${String(adminLevel)}).`
  );
}

function buildUpdatedClaims(existingClaims) {
  const base = existingClaims && typeof existingClaims === 'object' ? { ...existingClaims } : {};
  base.admin = true;
  base.adminLevel = 'owner';
  return base;
}

/**
 * Ejecuta el bootstrap recuperable, transaccional e idempotente del Administrador Propietario
 * exclusivamente sobre instancias Admin SDK conectadas al emulador.
 *
 * @param {{
 *   auth: import('firebase-admin/auth').Auth,
 *   db: import('firebase-admin/firestore').Firestore,
 *   ownerEmail: string,
 *   now?: () => string,
 *   hooks?: {
 *     afterReservation?: () => Promise<void> | void,
 *     afterClaimsAssigned?: () => Promise<void> | void,
 *     afterAdminUserWrite?: () => Promise<void> | void,
 *     beforeAuditWrite?: () => Promise<void> | void,
 *     afterAuditWrite?: () => Promise<void> | void,
 *   }
 * }} params
 */
export async function runOwnerBootstrap({ auth, db, ownerEmail, now = () => new Date().toISOString(), hooks = {} }) {
  if (!auth || !db) {
    throw new Error('❌ Se requieren instancias válidas de auth y db.');
  }

  const normalizedEmail = String(ownerEmail || '').trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('❌ Debe especificarse un correo electrónico válido para el propietario.');
  }

  // 1. Obtener y validar el usuario en Auth Emulator
  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(normalizedEmail);
  } catch (err) {
    throw new Error(`❌ Usuario propietario no encontrado en Auth Emulator (${normalizedEmail}): ${err?.message || err}`);
  }

  if (userRecord.disabled) {
    throw new Error(`❌ El usuario propietario (${userRecord.uid}) está deshabilitado.`);
  }
  if (userRecord.emailVerified !== true) {
    throw new Error(`❌ El correo del propietario (${normalizedEmail}) no está verificado (emailVerified !== true).`);
  }

  // Validar que no existan claims administrativos contradictorios antes de tocar Firestore o Auth
  assertNoContradictoryAdminClaims(userRecord.customClaims);
  const claimsAlreadyAssigned = hasOwnerClaims(userRecord.customClaims);

  const bootstrapRef = db.doc(BOOTSTRAP_DOC_PATH);
  const adminUserRef = db.collection(ADMIN_USERS_COLLECTION).doc(userRecord.uid);
  const auditDocId = `bootstrap-owner-${userRecord.uid}`;
  const auditRef = db.collection(ADMIN_AUDIT_COLLECTION).doc(auditDocId);

  // 2. Reserva atómica transaccional en /system/adminBootstrap (fuente de verdad de exclusividad)
  const reservation = await db.runTransaction(async (tx) => {
    const snap = await tx.get(bootstrapRef);
    const ts = now();

    if (!snap.exists) {
      // Si claims ya existían en Auth sin reserva previa, verificar que no haya otro owner en Auth
      if (claimsAlreadyAssigned) {
        const listResult = await auth.listUsers(1000);
        const otherOwner = listResult.users.find((u) => u.uid !== userRecord.uid && hasOwnerClaims(u.customClaims));
        if (otherOwner) {
          throw new Error(
            `❌ Conflicto: ya existe otro usuario con claims de propietario en Auth (${otherOwner.uid}).`
          );
        }
      }

      const initialStatus = claimsAlreadyAssigned ? BOOTSTRAP_STATES.CLAIMS_ASSIGNED : BOOTSTRAP_STATES.PENDING;
      tx.set(bootstrapRef, {
        ownerUid: userRecord.uid,
        ownerEmail: userRecord.email,
        status: initialStatus,
        claimsVerified: claimsAlreadyAssigned,
        createdAt: ts,
        updatedAt: ts,
      });

      return {
        status: initialStatus,
        reconciled: claimsAlreadyAssigned,
        completedAt: null,
      };
    }

    const existing = snap.data();

    if (existing.ownerUid !== userRecord.uid) {
      throw new Error(
        `❌ Conflicto: ya existe otro propietario reservado en ${BOOTSTRAP_DOC_PATH} (ownerUid: ${existing.ownerUid}).`
      );
    }

    if (existing.status === BOOTSTRAP_STATES.PENDING && claimsAlreadyAssigned) {
      tx.set(
        bootstrapRef,
        {
          status: BOOTSTRAP_STATES.CLAIMS_ASSIGNED,
          claimsVerified: true,
          updatedAt: ts,
        },
        { merge: true }
      );
      return {
        status: BOOTSTRAP_STATES.CLAIMS_ASSIGNED,
        reconciled: true,
        completedAt: existing.completedAt || null,
      };
    }

    return {
      status: existing.status,
      reconciled: false,
      completedAt: existing.completedAt || null,
    };
  });

  if (typeof hooks.afterReservation === 'function') {
    await hooks.afterReservation();
  }

  // 3. Verificación estricta de consistencia cuando el estado previo ya es 'completed'
  if (reservation.status === BOOTSTRAP_STATES.COMPLETED) {
    const freshUser = await auth.getUser(userRecord.uid);
    const freshClaimsValid = hasOwnerClaims(freshUser.customClaims);
    if (!freshClaimsValid) {
      throw new Error(
        `❌ Estado inconsistente en completed: los Custom Claims de Auth para ${userRecord.uid} no coinciden con { admin: true, adminLevel: "owner" }. Requiere revisión manual.`
      );
    }

    const [adminUserSnap, auditSnap] = await Promise.all([adminUserRef.get(), auditRef.get()]);

    if (adminUserSnap.exists) {
      const adminData = adminUserSnap.data();
      if (adminData.adminLevel !== 'owner') {
        throw new Error(
          `❌ Estado inconsistente en completed: /adminUsers/${userRecord.uid} tiene adminLevel="${String(adminData.adminLevel)}". Requiere revisión manual.`
        );
      }
      if (adminData.status !== 'active') {
        throw new Error(
          `❌ Estado inconsistente en completed: /adminUsers/${userRecord.uid} tiene status="${String(adminData.status)}". Requiere revisión manual.`
        );
      }
    }

    if (auditSnap.exists) {
      const auditData = auditSnap.data();
      if (auditData.targetUid !== userRecord.uid) {
        throw new Error(
          `❌ Estado inconsistente en completed: la auditoría ${auditDocId} no corresponde al UID esperado. Requiere revisión manual.`
        );
      }
    }

    // Si todo existe y es consistente, retornar éxito idempotente
    if (adminUserSnap.exists && auditSnap.exists) {
      return {
        status: BOOTSTRAP_STATES.COMPLETED,
        idempotent: true,
        reconciled: false,
        recovered: false,
        uid: userRecord.uid,
        email: userRecord.email,
        customClaims: freshUser.customClaims,
      };
    }
    // Si falta únicamente adminUsers/{uid} o auditSnap (con claims y reserva válidos), continúa abajo para recuperación segura.
  }

  // 4. Asignar y verificar Custom Claims si aún no estaban asignados
  let verifiedClaims = (await auth.getUser(userRecord.uid)).customClaims || {};
  if (!hasOwnerClaims(verifiedClaims)) {
    const nextClaims = buildUpdatedClaims(verifiedClaims);
    await auth.setCustomUserClaims(userRecord.uid, nextClaims);

    const reloaded = await auth.getUser(userRecord.uid);
    if (!hasOwnerClaims(reloaded.customClaims)) {
      throw new Error('❌ Error verificando los Custom Claims asignados tras setCustomUserClaims.');
    }
    verifiedClaims = reloaded.customClaims;

    await bootstrapRef.set(
      {
        status: BOOTSTRAP_STATES.CLAIMS_ASSIGNED,
        ownerUid: userRecord.uid,
        ownerEmail: userRecord.email,
        claimsVerified: true,
        updatedAt: now(),
      },
      { merge: true }
    );
  }

  if (typeof hooks.afterClaimsAssigned === 'function') {
    await hooks.afterClaimsAssigned();
  }

  // 5. Crear o actualizar /adminUsers/{uid} de forma transaccional preservando createdAt
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(adminUserRef);
    const ts = now();
    if (!snap.exists) {
      tx.set(adminUserRef, {
        uid: userRecord.uid,
        email: userRecord.email,
        adminLevel: 'owner',
        status: 'active',
        createdAt: ts,
        updatedAt: ts,
      });
    } else {
      const existingData = snap.data();
      if (existingData.adminLevel && existingData.adminLevel !== 'owner') {
        throw new Error(
          `❌ Estado inconsistente en /adminUsers/${userRecord.uid}: adminLevel="${String(existingData.adminLevel)}". Requiere revisión manual.`
        );
      }
      if (existingData.status && existingData.status !== 'active') {
        throw new Error(
          `❌ Estado inconsistente en /adminUsers/${userRecord.uid}: status="${String(existingData.status)}". Requiere revisión manual.`
        );
      }
      tx.set(
        adminUserRef,
        {
          uid: userRecord.uid,
          email: userRecord.email,
          adminLevel: 'owner',
          status: 'active',
          createdAt: existingData.createdAt || ts,
          updatedAt: ts,
        },
        { merge: true }
      );
    }
  });

  if (typeof hooks.afterAdminUserWrite === 'function') {
    await hooks.afterAdminUserWrite();
  }

  if (typeof hooks.beforeAuditWrite === 'function') {
    await hooks.beforeAuditWrite();
  }

  // 6. Registrar auditoría determinista exactamente una vez (idempotente bajo concurrencia)
  try {
    await auditRef.create({
      action: 'OWNER_BOOTSTRAP',
      targetUid: userRecord.uid,
      targetEmail: userRecord.email,
      adminLevel: 'owner',
      reconciled: reservation.reconciled,
      environment: 'emulator',
      createdAt: now(),
    });
  } catch (err) {
    const isAlreadyExists = err?.code === 6 || /ALREADY_EXISTS/i.test(String(err?.message || ''));
    if (!isAlreadyExists) {
      throw err;
    }
  }

  if (typeof hooks.afterAuditWrite === 'function') {
    await hooks.afterAuditWrite();
  }

  // 7. Marcar bootstrap como completed de forma transaccional
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(bootstrapRef);
    const existing = snap.data();
    if (!snap.exists || existing.ownerUid !== userRecord.uid) {
      throw new Error('❌ Reserva perdida o alterada antes de completar el bootstrap.');
    }
    const ts = now();
    tx.set(
      bootstrapRef,
      {
        status: BOOTSTRAP_STATES.COMPLETED,
        ownerUid: userRecord.uid,
        ownerEmail: userRecord.email,
        claimsVerified: true,
        completedAt: existing.completedAt || ts,
        updatedAt: ts,
      },
      { merge: true }
    );
  });

  return {
    status: BOOTSTRAP_STATES.COMPLETED,
    idempotent: false,
    reconciled: reservation.reconciled,
    recovered: reservation.status === BOOTSTRAP_STATES.COMPLETED,
    uid: userRecord.uid,
    email: userRecord.email,
    customClaims: verifiedClaims,
  };
}
