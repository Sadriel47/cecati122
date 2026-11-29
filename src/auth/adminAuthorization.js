export const AUTH_STATES = {
  LOADING: 'loading',
  UNAUTHENTICATED: 'unauthenticated',
  AUTHORIZATION_PENDING: 'authorization-pending',
  AUTHORIZED: 'authorized',
  UNAUTHORIZED: 'unauthorized',
  AUTHORIZATION_ERROR: 'authorization-error',
};

export const VALID_ADMIN_LEVELS = new Set(['owner', 'backup']);

export const EMPTY_ADMIN_CAPABILITIES = Object.freeze({
  canManageSettings: false,
  canPurgeRegistrations: false,
  canDeleteCourses: false,
  canDeleteCategories: false,
  canDeleteSpecialties: false,
  canManageAdminUsers: false,
  canReadAdminAudit: false,
});

export const OWNER_ADMIN_CAPABILITIES = Object.freeze({
  canManageSettings: true,
  canPurgeRegistrations: true,
  canDeleteCourses: true,
  canDeleteCategories: true,
  canDeleteSpecialties: true,
  canManageAdminUsers: true,
  canReadAdminAudit: true,
});

export const BACKUP_ADMIN_CAPABILITIES = Object.freeze({
  canManageSettings: false,
  canPurgeRegistrations: false,
  canDeleteCourses: false,
  canDeleteCategories: false,
  canDeleteSpecialties: false,
  canManageAdminUsers: false,
  canReadAdminAudit: false,
});

/**
 * Devuelve la matriz de capacidades administrativas según el nivel autorizado.
 * @param {'owner' | 'backup' | null | undefined} adminLevel
 */
export function getAdminCapabilities(adminLevel) {
  if (adminLevel === 'owner') return OWNER_ADMIN_CAPABILITIES;
  if (adminLevel === 'backup') return BACKUP_ADMIN_CAPABILITIES;
  return EMPTY_ADMIN_CAPABILITIES;
}

/**
 * Evalúa de forma estricta (fail-closed) los Custom Claims de un ID token de Firebase.
 * Solo autoriza cuando claims.admin === true y claims.adminLevel es 'owner' o 'backup'.
 *
 * @param {Record<string, unknown> | null | undefined} claims
 * @returns {{ authorized: boolean, adminLevel: 'owner' | 'backup' | null, reason: string }}
 */
export function evaluateAdminClaims(claims) {
  if (!claims || typeof claims !== 'object') {
    return { authorized: false, adminLevel: null, reason: 'no-admin-claims' };
  }

  const { admin, adminLevel, role } = claims;

  if (admin === true && typeof adminLevel === 'string' && VALID_ADMIN_LEVELS.has(adminLevel)) {
    return {
      authorized: true,
      adminLevel,
      reason: 'valid-claims',
    };
  }

  if (admin === true && adminLevel === undefined) {
    return { authorized: false, adminLevel: null, reason: 'incomplete-claims' };
  }

  if (admin === true && !VALID_ADMIN_LEVELS.has(adminLevel)) {
    return { authorized: false, adminLevel: null, reason: 'unknown-admin-level' };
  }

  if (adminLevel !== undefined && admin !== true) {
    return { authorized: false, adminLevel: null, reason: 'contradictory-claims' };
  }

  if (admin !== undefined && admin !== true) {
    return { authorized: false, adminLevel: null, reason: 'contradictory-claims' };
  }

  if (role === 'ADMIN') {
    return { authorized: false, adminLevel: null, reason: 'legacy-role-insufficient' };
  }

  return { authorized: false, adminLevel: null, reason: 'no-admin-claims' };
}

/**
 * Lee y valida los Custom Claims directamente desde el ID token del usuario Firebase.
 * Nunca utiliza información de Firestore ni localStorage para conceder privilegios.
 *
 * @param {import('firebase/auth').User | null} firebaseUser
 * @param {{ forceRefresh?: boolean }} [options]
 * @returns {Promise<{ status: string, isAdmin: boolean, adminLevel: 'owner' | 'backup' | null, reason: string }>}
 */
export async function resolveTokenAuthorization(firebaseUser, { forceRefresh = false } = {}) {
  if (!firebaseUser) {
    return {
      status: AUTH_STATES.UNAUTHENTICATED,
      isAdmin: false,
      adminLevel: null,
      reason: 'unauthenticated',
    };
  }

  try {
    const tokenResult = await firebaseUser.getIdTokenResult(forceRefresh);
    const evaluation = evaluateAdminClaims(tokenResult?.claims);

    if (evaluation.authorized) {
      return {
        status: AUTH_STATES.AUTHORIZED,
        isAdmin: true,
        adminLevel: evaluation.adminLevel,
        capabilities: getAdminCapabilities(evaluation.adminLevel),
        reason: evaluation.reason,
      };
    }

    return {
      status: AUTH_STATES.UNAUTHORIZED,
      isAdmin: false,
      adminLevel: null,
      capabilities: EMPTY_ADMIN_CAPABILITIES,
      reason: evaluation.reason,
    };
  } catch {
    return {
      status: AUTH_STATES.AUTHORIZATION_ERROR,
      isAdmin: false,
      adminLevel: null,
      capabilities: EMPTY_ADMIN_CAPABILITIES,
      reason: 'token-read-error',
    };
  }
}

/**
 * Construye una representación segura y mínima del usuario autenticado (sin tokens ni claims crudos).
 * @param {import('firebase/auth').User | null} firebaseUser
 */
export function toSafeAuthUser(firebaseUser) {
  if (!firebaseUser) return null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email || '',
    emailVerified: Boolean(firebaseUser.emailVerified),
    displayName: firebaseUser.displayName || '',
  };
}
