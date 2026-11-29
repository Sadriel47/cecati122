import { useState, useEffect, useCallback } from 'react';
import { checkFirebaseStatus, getFirebaseAuth } from '../../services/db';
import { signInWithEmailAndPassword, setPersistence, browserSessionPersistence } from 'firebase/auth';
import { useAuth } from '../../context/AuthContext';
import { AUTH_STATES } from '../../auth/adminAuthorization';

function mapLoginErrorMessage(err) {
  const code = err?.code || '';
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return 'Credenciales incorrectas.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos fallidos. Intenta nuevamente más tarde.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Error de conexión al verificar credenciales.';
  }
  if (code === 'auth/user-disabled') {
    return 'Esta cuenta se encuentra deshabilitada.';
  }
  return 'No se pudo iniciar sesión. Verifica tu conexión e inténtalo de nuevo.';
}

export function useAdminAuth({ showToast }) {
  const {
    authUser,
    loading,
    isAuthenticated,
    isAdmin,
    adminLevel,
    capabilities,
    authorizationStatus,
    authorizationReason,
    refreshAuthorization,
    logout: authLogout,
    sessionExpiredNotice,
    clearSessionNotice,
  } = useAuth();

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isFirebase = checkFirebaseStatus();

  useEffect(() => {
    if (sessionExpiredNotice) {
      showToast?.('Tu sesión ha expirado por inactividad', 'error');
      clearSessionNotice();
    }
  }, [sessionExpiredNotice, clearSessionNotice, showToast]);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const auth = getFirebaseAuth();
    if (!auth || !isFirebase) {
      setAuthError('El servicio de autenticación no está disponible en este entorno.');
      return;
    }

    const email = loginEmail.trim();
    setSubmitting(true);
    try {
      await setPersistence(auth, browserSessionPersistence);
      await signInWithEmailAndPassword(auth, email, loginPassword);
      setLoginPassword('');
    } catch (err) {
      setLoginPassword('');
      console.error('Error en autenticación:', err?.code || 'unknown');
      setAuthError(mapLoginErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = useCallback(async () => {
    try {
      setAuthError('');
      await authLogout();
      showToast?.('Sesión cerrada correctamente');
    } catch {
      showToast?.('Error cerrando sesión', 'error');
    }
  }, [authLogout, showToast]);

  return {
    authUser,
    isAuthenticated,
    isAdmin,
    adminLevel,
    capabilities,
    authorizationStatus,
    authorizationReason,
    isLoggedIn: authorizationStatus === AUTH_STATES.AUTHORIZED && isAdmin,
    loginEmail,
    setLoginEmail,
    loginPassword,
    setLoginPassword,
    authError,
    submitting,
    isFirebase,
    authChecking: loading,
    refreshAuthorization,
    handleLoginSubmit,
    handleLogout,
  };
}
