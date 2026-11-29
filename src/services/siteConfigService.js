import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { isValidEmail } from '../utils/securityUtils.js';

/**
 * Estructura base de los 13 campos de configuración pública y bancaria.
 * No contiene datos institucionales reales ni bancarios sin confirmar.
 */
export const EMPTY_SITE_CONFIG = {
  whatsapp: '',
  facebook: '',
  phone: '',
  email: '',
  instagram: '',
  youtube: '',
  tiktok: '',
  address: '',
  schedule: '',
  bankName: '',
  bankAccountHolder: '',
  bankAccountNumber: '',
  bankClabe: '',
};

/**
 * Alias estructural mantenido por compatibilidad de importaciones existentes.
 */
export const DEFAULT_SITE_CONFIG = EMPTY_SITE_CONFIG;

const SETTINGS_COLLECTION = 'settings';
const CONTACT_DOC_ID = 'contact';

/**
 * Sanitiza un número telefónico para enlace wa.me.
 * Retorna '' si no existe un número válido configurado.
 * @param {string} rawNumber
 * @returns {string}
 */
export function getCleanWhatsAppNumber(rawNumber) {
  if (!rawNumber || !String(rawNumber).trim()) return '';
  const cleanDigits = String(rawNumber).replace(/\D/g, '');
  if (!cleanDigits) return '';
  if (cleanDigits.length === 10) {
    return `52${cleanDigits}`;
  }
  return cleanDigits;
}

/**
 * Genera la URL completa de WhatsApp con mensaje codificado, o '' si no hay número.
 * @param {string} rawNumber
 * @param {string} text
 * @returns {string}
 */
export function getWhatsAppUrl(rawNumber, text = '') {
  const number = getCleanWhatsAppNumber(rawNumber);
  if (!number) return '';
  const encodedText = encodeURIComponent(text);
  return `https://wa.me/${number}${encodedText ? `?text=${encodedText}` : ''}`;
}

/**
 * Consulta `settings/contact` en Firestore diferenciando explícitamente:
 * - status: 'exists' (documento presente)
 * - status: 'missing' (documento ausente sin error)
 * - status: 'error' (error de lectura/permisos/conexión)
 * No realiza escrituras automáticas ni fallback a datos ficticios.
 */
export async function getSiteConfigState({ firestoreDb = db, getDocFn = getDoc, docFn = doc } = {}) {
  if (!firestoreDb) {
    return {
      status: 'error',
      exists: null,
      error: 'Firestore no está inicializado.',
      config: { ...EMPTY_SITE_CONFIG },
    };
  }

  try {
    const docRef = docFn(firestoreDb, SETTINGS_COLLECTION, CONTACT_DOC_ID);
    const docSnap = await getDocFn(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data() || {};
      return {
        status: 'exists',
        exists: true,
        error: null,
        config: { ...EMPTY_SITE_CONFIG, ...data },
      };
    }

    return {
      status: 'missing',
      exists: false,
      error: null,
      config: { ...EMPTY_SITE_CONFIG },
    };
  } catch (err) {
    return {
      status: 'error',
      exists: null,
      error: err?.message || 'Error al leer la configuración de contacto.',
      config: { ...EMPTY_SITE_CONFIG },
    };
  }
}

/**
 * Obtiene la configuración de contacto desde Firestore.
 * @returns {Promise<Object>}
 */
export async function getSiteConfig() {
  const state = await getSiteConfigState();
  return state.config;
}

function isValidHttpUrl(raw) {
  if (!raw || !String(raw).trim()) return true;
  try {
    const parsed = new URL(String(raw).trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Valida los 13 campos de configuración pública y bancaria (`settings/contact`).
 * Mantiene campos opcionales como opcionales, pero exige formato válido cuando se proporcionan.
 * @param {Object} config
 * @returns {{ isValid: boolean, fieldErrors: Record<string, string>, errors: string[] }}
 */
export function validateSiteConfigPayload(config = {}) {
  const fieldErrors = {};

  const whatsapp = String(config.whatsapp || '').trim();
  if (whatsapp) {
    const digits = whatsapp.replace(/\D/g, '');
    if (digits.length < 10) {
      fieldErrors.whatsapp = 'El número de WhatsApp debe tener al menos 10 dígitos.';
    }
  }

  const email = String(config.email || '').trim();
  if (email && !isValidEmail(email)) {
    fieldErrors.email = 'Ingresa un correo electrónico válido.';
  }

  for (const socialField of ['facebook', 'instagram', 'youtube', 'tiktok']) {
    const val = String(config[socialField] || '').trim();
    if (val && !isValidHttpUrl(val)) {
      fieldErrors[socialField] = 'Ingresa una URL válida que inicie con http:// o https://.';
    }
  }

  const bankClabe = String(config.bankClabe || '').trim();
  if (bankClabe && !/^\d{18}$/.test(bankClabe)) {
    fieldErrors.bankClabe = 'La CLABE interbancaria debe tener exactamente 18 dígitos numéricos.';
  }

  const errors = Object.values(fieldErrors);
  return {
    isValid: errors.length === 0,
    fieldErrors,
    errors,
  };
}

/**
 * Guarda la configuración de contacto en Firestore (`settings/contact`).
 * @param {Object} newConfig
 * @param {Object} [deps]
 * @returns {Promise<Object>}
 */
export async function saveSiteConfig(newConfig = {}, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    setDocFn = setDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  const payload = {
    whatsapp: newConfig.whatsapp !== undefined ? String(newConfig.whatsapp).trim() : EMPTY_SITE_CONFIG.whatsapp,
    facebook: newConfig.facebook !== undefined ? String(newConfig.facebook).trim() : EMPTY_SITE_CONFIG.facebook,
    phone: newConfig.phone !== undefined ? String(newConfig.phone).trim() : EMPTY_SITE_CONFIG.phone,
    email: newConfig.email !== undefined ? String(newConfig.email).trim() : EMPTY_SITE_CONFIG.email,
    instagram: newConfig.instagram !== undefined ? String(newConfig.instagram).trim() : EMPTY_SITE_CONFIG.instagram,
    youtube: newConfig.youtube !== undefined ? String(newConfig.youtube).trim() : EMPTY_SITE_CONFIG.youtube,
    tiktok: newConfig.tiktok !== undefined ? String(newConfig.tiktok).trim() : EMPTY_SITE_CONFIG.tiktok,
    address: newConfig.address !== undefined ? String(newConfig.address).trim() : EMPTY_SITE_CONFIG.address,
    schedule: newConfig.schedule !== undefined ? String(newConfig.schedule).trim() : EMPTY_SITE_CONFIG.schedule,
    bankName: newConfig.bankName !== undefined ? String(newConfig.bankName).trim() : EMPTY_SITE_CONFIG.bankName,
    bankAccountHolder:
      newConfig.bankAccountHolder !== undefined
        ? String(newConfig.bankAccountHolder).trim()
        : EMPTY_SITE_CONFIG.bankAccountHolder,
    bankAccountNumber:
      newConfig.bankAccountNumber !== undefined
        ? String(newConfig.bankAccountNumber).trim()
        : EMPTY_SITE_CONFIG.bankAccountNumber,
    bankClabe: newConfig.bankClabe !== undefined ? String(newConfig.bankClabe).trim() : EMPTY_SITE_CONFIG.bankClabe,
    updatedAt: serverTimestampFn(),
  };

  const validation = validateSiteConfigPayload(payload);
  if (!validation.isValid) {
    const err = new Error(validation.errors[0]);
    err.fieldErrors = validation.fieldErrors;
    throw err;
  }

  if (!firestoreDb) {
    throw new Error('Firestore no está inicializado para guardar la configuración.');
  }

  const docRef = docFn(firestoreDb, SETTINGS_COLLECTION, CONTACT_DOC_ID);
  await setDocFn(docRef, payload, { merge: true });
  return payload;
}
