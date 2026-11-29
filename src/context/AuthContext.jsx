import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { getFirebaseAuth, checkFirebaseStatus } from '../services/db';
import { onAuthStateChanged, signOut as firebaseSignOut } from 'firebase/auth';
import { useIdleTimeout } from '../hooks/useIdleTimeout';
import {
  AUTH_STATES,
  getAdminCapabilities,
  resolveTokenAuthorization,
  toSafeAuthUser,
} from '../auth/adminAuthorization';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [authUser, setAuthUser] = useState(null);
  const [adminLevel, setAdminLevel] = useState(null);
  const [authorizationStatus, setAuthorizationStatus] = useState(AUTH_STATES.LOADING);
  const [authorizationReason, setAuthorizationReason] = useState(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);

  const firebaseUserRef = useRef(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const verifyUserAuthorization = useCallback(async (firebaseUser, { forceRefresh = false } = {}) => {
    const requestId = ++requestIdRef.current;
    firebaseUserRef.current = firebaseUser;

    if (!firebaseUser) {
      const unauthResult = {
        authorizationStatus: AUTH_STATES.UNAUTHENTICATED,
        status: AUTH_STATES.UNAUTHENTICATED,
        isAdmin: false,
        adminLevel: null,
        reason: 'unauthenticated',
      };
      if (mountedRef.current && requestId === requestIdRef.current) {
        setAuthUser(null);
        setAdminLevel(null);
        setAuthorizationStatus(AUTH_STATES.UNAUTHENTICATED);
        setAuthorizationReason('unauthenticated');
      }
      return unauthResult;
    }

    setAuthUser(toSafeAuthUser(firebaseUser));
    setAdminLevel(null);
    setAuthorizationStatus(AUTH_STATES.AUTHORIZATION_PENDING);
    setAuthorizationReason(null);

    const result = await resolveTokenAuthorization(firebaseUser, { forceRefresh });

    if (!mountedRef.current || requestId !== requestIdRef.current) {
      return {
        authorizationStatus: AUTH_STATES.UNAUTHORIZED,
        status: AUTH_STATES.UNAUTHORIZED,
        isAdmin: false,
        adminLevel: null,
        reason: 'stale-request',
        stale: true,
      };
    }

    if (result.status === AUTH_STATES.AUTHORIZED) {
      setAdminLevel(result.adminLevel);
      setAuthorizationStatus(AUTH_STATES.AUTHORIZED);
      setAuthorizationReason(result.reason);
      return {
        authorizationStatus: AUTH_STATES.AUTHORIZED,
        status: AUTH_STATES.AUTHORIZED,
        isAdmin: true,
        adminLevel: result.adminLevel,
        reason: result.reason,
      };
    }

    setAdminLevel(null);
    setAuthorizationStatus(result.status);
    setAuthorizationReason(result.reason);
    return {
      authorizationStatus: result.status,
      status: result.status,
      isAdmin: false,
      adminLevel: null,
      reason: result.reason,
    };
  }, []);

  useEffect(() => {
    const isConnected = checkFirebaseStatus();
    const auth = isConnected ? getFirebaseAuth() : null;

    if (!auth) {
      firebaseUserRef.current = null;
      setAuthUser(null);
      setAdminLevel(null);
      setAuthorizationStatus(AUTH_STATES.UNAUTHENTICATED);
      setAuthorizationReason('firebase-unavailable');
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      verifyUserAuthorization(currentUser, { forceRefresh: false });
    });

    return () => {
      requestIdRef.current += 1;
      unsubscribe();
    };
  }, [verifyUserAuthorization]);

  const refreshAuthorization = useCallback(async () => {
    const currentUser = firebaseUserRef.current;
    if (!currentUser) {
      return await verifyUserAuthorization(null);
    }
    return await verifyUserAuthorization(currentUser, { forceRefresh: true });
  }, [verifyUserAuthorization]);

  const logout = useCallback(async (reason = null) => {
    requestIdRef.current += 1;
    firebaseUserRef.current = null;

    const auth = getFirebaseAuth();
    if (auth) {
      try {
        await firebaseSignOut(auth);
      } catch (err) {
        console.error('Error al cerrar sesión en Firebase:', err?.code || 'unknown');
      }
    }

    if (!mountedRef.current) return;
    setAuthUser(null);
    setAdminLevel(null);
    setAuthorizationStatus(AUTH_STATES.UNAUTHENTICATED);
    setAuthorizationReason('signed-out');

    if (reason === 'inactivity') {
      setSessionExpiredNotice(true);
    }
  }, []);

  const isAuthenticated = Boolean(authUser);
  const isAdmin =
    authorizationStatus === AUTH_STATES.AUTHORIZED &&
    (adminLevel === 'owner' || adminLevel === 'backup');
  const capabilities = getAdminCapabilities(isAdmin ? adminLevel : null);
  const loading =
    authorizationStatus === AUTH_STATES.LOADING ||
    authorizationStatus === AUTH_STATES.AUTHORIZATION_PENDING;

  // Expiración por inactividad a los 30 minutos cuando existe sesión autenticada
  useIdleTimeout(
    () => {
      logout('inactivity');
    },
    30 * 60 * 1000,
    isAuthenticated
  );

  const clearSessionNotice = useCallback(() => setSessionExpiredNotice(false), []);

  return (
    <AuthContext.Provider
      value={{
        authUser,
        user: authUser,
        loading,
        isAuthenticated,
        isAdmin,
        adminLevel,
        capabilities,
        authorizationStatus,
        authorizationReason,
        refreshAuthorization,
        logout,
        sessionExpiredNotice,
        clearSessionNotice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe ser usado dentro de un AuthProvider');
  }
  return context;
}
