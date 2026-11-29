import { formatDisplayCoursePrice } from './coursePriceUtils.js';
import { isValidImageSrc } from './imageUtils.js';

/**
 * Utilidades de seguridad: Sanitización contra XSS, validación de esquemas y rate limiting en cliente.
 */

const lastActionTimes = {};

/**
 * Previene envíos masivos seguidos (Debouncing / Throttling Anti-Spam en cliente).
 * @param {string} actionKey Clave identificadora de la acción (ej. 'save_course')
 * @param {number} cooldownMs Tiempo mínimo en ms entre envíos (por defecto 2000 ms)
 * @returns {boolean} true si está permitido, false si se bloquea por spam
 */
export function rateLimitCheck(actionKey, cooldownMs = 2000) {
  const now = Date.now();
  const lastTime = lastActionTimes[actionKey] || 0;
  if (now - lastTime < cooldownMs) {
    return false;
  }
  lastActionTimes[actionKey] = now;
  return true;
}

/**
 * Verifica el tiempo de enfriamiento (45 segundos) entre pre-registros en el mismo dispositivo.
 */
export function checkRegistrationCooldown(cooldownSeconds = 45) {
  const lastTs = localStorage.getItem('last_preregistro_ts');
  if (lastTs) {
    const elapsed = (Date.now() - parseInt(lastTs, 10)) / 1000;
    if (elapsed < cooldownSeconds) {
      const remaining = Math.ceil(cooldownSeconds - elapsed);
      return { allowed: false, remaining };
    }
  }
  return { allowed: true, remaining: 0 };
}

/**
 * Registra la marca de tiempo del último pre-registro exitoso.
 */
export function recordRegistrationTimestamp() {
  localStorage.setItem('last_preregistro_ts', String(Date.now()));
}

/**
 * Limpia y escapa cadenas de texto contra ataques Cross-Site Scripting (XSS).
 * @param {string} input 
 * @returns {string} Cadena limpia y escapada
 */
export function sanitizeInput(input) {
  if (typeof input !== 'string') return '';

  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;')
    .replace(/javascript:/gi, '')
    .replace(/data:/gi, '')
    .replace(/vbscript:/gi, '')
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .trim();
}

/**
 * Valida formato de correo electrónico.
 */
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const regex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return regex.test(email.trim());
}

/**
 * Limpia texto plano eliminando vectores de scripts/esquemas peligrosos sin alterar
 * caracteres legibles (&, /, ', ") al almacenarse en Firestore.
 * @param {string} input
 * @returns {string}
 */
export function sanitizePlainText(input) {
  if (typeof input !== 'string') return '';

  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/javascript:/gi, '')
    .replace(/data:/gi, '')
    .replace(/vbscript:/gi, '')
    .trim();
}

export const ALLOWED_COURSE_STATUSES = ['active', 'inactive', 'draft'];
export const TOGGLEABLE_COURSE_STATUSES = ['active', 'inactive'];

/**
 * Valida el esquema de datos de un curso antes de enviarse a la base de datos.
 * Aplica la misma política para guardado completo y actualizaciones rápidas.
 * @param {Object} data
 * @param {{ requireImage?: boolean, requirePrice?: boolean }} [options]
 */
export function validateCourseSchema(data = {}, options = {}) {
  const { requireImage = false, requirePrice = true } = options;
  const errors = [];

  if (!data.title || typeof data.title !== 'string' || data.title.trim().length < 3) {
    errors.push("El título del curso debe tener al menos 3 caracteres.");
  } else if (data.title.trim().length > 150) {
    errors.push("El título no puede exceder 150 caracteres.");
  }

  if (!data.category || typeof data.category !== 'string' || !data.category.trim()) {
    errors.push("La categoría del curso es obligatoria.");
  }

  if (data.status !== undefined && !ALLOWED_COURSE_STATUSES.includes(data.status)) {
    errors.push("El estado del curso debe ser 'active', 'inactive' o 'draft'.");
  }

  if (requirePrice) {
    if (formatDisplayCoursePrice(data.price) === '') {
      errors.push("El precio del curso debe ser un monto válido mayor o igual a 0.");
    }
  } else if (data.price !== undefined && data.price !== '' && formatDisplayCoursePrice(data.price) === '') {
    errors.push("El precio del curso no es válido.");
  }

  if (data.shift !== undefined && (typeof data.shift !== 'string' || !data.shift.trim())) {
    errors.push("El turno debe ser un texto válido (Matutino, Vespertino, Sabatino, etc.).");
  }

  if (data.instructor !== undefined) {
    if (typeof data.instructor !== 'string') {
      errors.push("El nombre del profesor(a) debe ser una cadena de texto.");
    } else if (data.instructor.trim().length > 120) {
      errors.push("El nombre del profesor(a) no puede exceder 120 caracteres.");
    }
  }

  const startDate = typeof data.startDate === 'string' ? data.startDate.trim() : '';
  const endDate = typeof data.endDate === 'string' ? data.endDate.trim() : '';
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    errors.push("La fecha de inicio debe tener formato YYYY-MM-DD.");
  }
  if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    errors.push("La fecha de término debe tener formato YYYY-MM-DD.");
  }
  if (startDate && endDate && endDate < startDate) {
    errors.push("La fecha de término no puede ser anterior a la fecha de inicio.");
  }

  const imageVal = typeof data.image === 'string' ? data.image.trim() : '';
  if (requireImage && !imageVal) {
    errors.push("Debes proporcionar una imagen válida o subir un archivo para el curso.");
  } else if (imageVal && !isValidImageSrc(imageVal)) {
    errors.push("La URL de la imagen del curso no es válida.");
  }

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Valida el esquema de pre-registro de alumnos (Nombre 3-80 caracteres, teléfono exactamente 10 dígitos, correo opcional).
 */
export function validateRegistrationSchema(data) {
  const errors = [];

  const fullName = (data.fullName || '').trim();
  if (!fullName || fullName.length < 3 || fullName.length > 80) {
    errors.push("El nombre completo debe tener entre 3 y 80 caracteres.");
  }

  const cleanPhone = (data.phone || '').replace(/\D/g, '');
  if (!cleanPhone || cleanPhone.length !== 10) {
    errors.push("El teléfono debe constar de exactamente 10 dígitos numéricos.");
  }

  const email = (data.email || '').trim().toLowerCase();
  if (email.length > 0 && !isValidEmail(email)) {
    errors.push("Ingresa una dirección de correo electrónico válida.");
  }

  return {
    isValid: errors.length === 0,
    cleanPhone,
    errors
  };
}
