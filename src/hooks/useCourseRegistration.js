import { useState } from 'react';
import { createPreRegistration } from '../services/registrationService.js';
import { checkRegistrationCooldown } from '../utils/securityUtils.js';

/**
 * Ejecuta el flujo de envío de pre-registro separando carga, éxito confirmado por Firestore,
 * manejo de errores y protección frente a doble envío.
 */
export async function submitCourseRegistration({
  formData,
  selectedCourse,
  honeypot = '',
  submittingReg = false,
  createFn = createPreRegistration,
  cooldownCheckFn = checkRegistrationCooldown,
  setSubmittingReg,
  setRegError,
  setRegisterSuccess,
  setLastRegistered,
  resetFormData,
  resetHoneypot,
}) {
  if (submittingReg) {
    return { skipped: 'in_flight' };
  }

  setRegError('');

  if (String(honeypot || '').trim() !== '') {
    setRegisterSuccess(true);
    resetFormData();
    resetHoneypot();
    return { skipped: 'honeypot' };
  }

  const cooldown = cooldownCheckFn(45);
  if (!cooldown.allowed) {
    const msg = `Por favor espera ${cooldown.remaining} segundos antes de enviar otro pre-registro.`;
    setRegError(msg);
    return { ok: false, error: msg };
  }

  setSubmittingReg(true);

  try {
    const payload = {
      fullName: formData.fullName,
      phone: formData.phone,
      email: formData.email,
      courseId: selectedCourse.id,
      courseTitle: selectedCourse.title,
    };

    const created = await createFn(payload);
    setLastRegistered(created);
    setRegisterSuccess(true);
    resetFormData();
    return { ok: true, created };
  } catch (err) {
    const msg = err?.message || 'Ocurrió un error al procesar tu solicitud.';
    setRegError(msg);
    setRegisterSuccess(false);
    return { ok: false, error: msg, code: err?.code };
  } finally {
    setSubmittingReg(false);
  }
}

export function useCourseRegistration() {
  const [formData, setFormData] = useState({ fullName: '', phone: '', email: '', preferredSchedule: '' });
  const [honeypot, setHoneypot] = useState('');
  const [regError, setRegError] = useState('');
  const [registerSuccess, setRegisterSuccess] = useState(false);
  const [submittingReg, setSubmittingReg] = useState(false);
  const [lastRegistered, setLastRegistered] = useState(null);

  const handleRegisterSubmit = async (e, selectedCourse) => {
    e.preventDefault();
    return submitCourseRegistration({
      formData,
      selectedCourse,
      honeypot,
      submittingReg,
      setSubmittingReg,
      setRegError,
      setRegisterSuccess,
      setLastRegistered,
      resetFormData: () => setFormData({ fullName: '', phone: '', email: '', preferredSchedule: '' }),
      resetHoneypot: () => setHoneypot(''),
    });
  };

  return {
    formData,
    setFormData,
    honeypot,
    setHoneypot,
    regError,
    registerSuccess,
    setRegisterSuccess,
    submittingReg,
    lastRegistered,
    handleRegisterSubmit,
  };
}
