import { useState, useCallback } from 'react';
import {
  getAllTestimonialsAdmin,
  saveTestimonial as saveTestimonialToDb,
  deleteTestimonial as deleteTestimonialFromDb,
  toggleTestimonialStatus
} from '../../services/db';
import {
  applySavedEntityToList,
  applyToggledStatusToList,
  applyDeletedEntityFromList,
} from '../../utils/adminMutationState';

export function useAdminTestimonials({ showToast, setConfirmModal, fetchStorageInfo }) {
  const [testimonials, setTestimonials] = useState([]);
  const [loadingTestimonials, setLoadingTestimonials] = useState(false);
  const [testimonialsError, setTestimonialsError] = useState(null);
  const [isTestimonialModalOpen, setIsTestimonialModalOpen] = useState(false);
  const [currentTestimonial, setCurrentTestimonial] = useState(null);
  const [savingTestimonial, setSavingTestimonial] = useState(false);

  const [tStudentName, setTStudentName] = useState('');
  const [tRoleOrCourse, setTRoleOrCourse] = useState('');
  const [tTitle, setTTitle] = useState('');
  const [tComment, setTComment] = useState('');
  const [tRating, setTRating] = useState(5);
  const [tStatus, setTStatus] = useState('published');
  const [tAvatar, setTAvatar] = useState('');
  const [tAvatarFile, setTAvatarFile] = useState(null);

  const fetchTestimonials = useCallback(async ({ forceRefresh = false } = {}) => {
    setLoadingTestimonials(true);
    setTestimonialsError(null);
    try {
      const data = await getAllTestimonialsAdmin({ forceRefresh });
      setTestimonials(data);
    } catch (err) {
      setTestimonialsError(err?.message || "No se pudieron cargar los testimonios.");
      showToast?.("Error cargando testimonios", "error");
    } finally {
      setLoadingTestimonials(false);
    }
  }, [showToast]);

  const openTestimonialModal = (item = null) => {
    setCurrentTestimonial(item);
    setTAvatarFile(null);
    if (item) {
      setTStudentName(item.studentName || '');
      setTRoleOrCourse(item.roleOrCourse || '');
      setTTitle(item.title || '');
      setTComment(item.comment || '');
      setTRating(item.rating || 5);
      setTStatus(item.status || 'published');
      setTAvatar(item.avatar || '');
    } else {
      setTStudentName('');
      setTRoleOrCourse('Alumno de Informática');
      setTTitle('');
      setTComment('');
      setTRating(5);
      setTStatus('published');
      setTAvatar('/assets/img/testimonial-profile-1.png');
    }
    setIsTestimonialModalOpen(true);
  };

  const closeTestimonialModal = () => {
    setIsTestimonialModalOpen(false);
    setCurrentTestimonial(null);
    setTAvatarFile(null);
  };

  const handleSaveTestimonial = async (e) => {
    e.preventDefault();
    if (savingTestimonial) return;
    setSavingTestimonial(true);
    const testimonialData = {
      studentName: tStudentName,
      roleOrCourse: tRoleOrCourse,
      title: tTitle,
      comment: tComment,
      rating: tRating,
      status: tStatus,
      avatar: tAvatar,
      ...(currentTestimonial?.avatar ? { previousAvatar: currentTestimonial.avatar } : {}),
    };
    if (currentTestimonial) testimonialData.id = currentTestimonial.id;

    try {
      const saved = await saveTestimonialToDb(testimonialData, tAvatarFile);
      setTestimonials((prev) => applySavedEntityToList(prev, saved, currentTestimonial));
      if (saved?.storageCleanupWarning) {
        showToast?.(`Testimonio guardado, pero ${saved.storageCleanupWarning}`, "error");
      } else {
        showToast?.(currentTestimonial ? "Testimonio actualizado" : "Testimonio guardado");
      }
      closeTestimonialModal();
    } catch (err) {
      showToast?.(err?.message || "Error al guardar testimonio", "error");
    } finally {
      setSavingTestimonial(false);
    }
  };

  const handleToggleTestimonialStatus = async (id, currentStatus) => {
    try {
      const resultStatus = await toggleTestimonialStatus(id, currentStatus);
      const nextStatus = typeof resultStatus === 'string'
        ? resultStatus
        : (currentStatus === 'published' ? 'draft' : 'published');
      setTestimonials((prev) => applyToggledStatusToList(prev, id, nextStatus));
      showToast?.("Estado de testimonio actualizado");
    } catch (err) {
      showToast?.(err?.message || "Error al cambiar estado de testimonio", "error");
    }
  };

  const handleDeleteTestimonial = (id, name) => {
    setConfirmModal?.({
      open: true,
      title: '¿Eliminar Testimonio?',
      message: `¿Estás seguro de eliminar el testimonio de "${name}"?`,
      actionText: 'Eliminar Testimonio',
      onConfirm: async () => {
        try {
          await deleteTestimonialFromDb(id);
          setTestimonials((prev) => applyDeletedEntityFromList(prev, id));
          showToast?.("Testimonio eliminado");
        } catch (err) {
          showToast?.(err?.message || "Error al eliminar testimonio", "error");
        }
      }
    });
  };

  return {
    testimonials,
    loadingTestimonials,
    testimonialsError,
    fetchTestimonials,
    isTestimonialModalOpen,
    currentTestimonial,
    savingTestimonial,
    openTestimonialModal,
    closeTestimonialModal,
    handleSaveTestimonial,
    handleToggleTestimonialStatus,
    handleDeleteTestimonial,
    tStudentName, setTStudentName,
    tRoleOrCourse, setTRoleOrCourse,
    tTitle, setTTitle,
    tComment, setTComment,
    tRating, setTRating,
    tStatus, setTStatus,
    tAvatar, setTAvatar,
    setTAvatarFile
  };
}
