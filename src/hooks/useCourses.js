import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getCourses, saveCourse, deleteCourse, updateCourseStatus } from '../services/db';
import { rateLimitCheck, sanitizePlainText, validateCourseSchema, TOGGLEABLE_COURSE_STATUSES } from '../utils/securityUtils';
import { validateCourseSpecialtySelection, resolveCourseSpecialty, resolveCourseCategory } from '../utils/catalogUtils';
import { validateCourseImageFile } from '../utils/imageUtils';
import { formatDateRange, formatCourseDate, formatSchedulesToString } from '../utils/dateUtils';
import { courseMatchesSearch } from '../utils/searchUtils';
import { computeCourseAdminStats } from '../utils/adminMetricsUtils';
import {
  applySavedEntityToList,
  applyToggledStatusToList,
  applyDeletedEntityFromList,
} from '../utils/adminMutationState';

/**
 * Custom hook para la gestión reactiva de cursos y mutaciones con Firebase.
 */
export function useCourses({
  showToast,
  onCourseMutated,
  catalogCategories = [],
  catalogSpecialties = [],
}) {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [coursesError, setCoursesError] = useState(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [pendingCourseIds, setPendingCourseIds] = useState([]);
  const pendingIdsRef = useRef(new Set());
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilterState] = useState('todos');
  const [specialtyFilter, setSpecialtyFilter] = useState('todas');
  const [statusFilter, setStatusFilter] = useState('todos');

  const setCategoryFilter = useCallback((nextCategory) => {
    setCategoryFilterState(nextCategory);
    setSpecialtyFilter((prevSpec) => {
      if (prevSpec === 'todas' || prevSpec === '__unassigned__') return prevSpec;
      if (nextCategory === 'todos') return prevSpec;
      const specObj = catalogSpecialties.find((s) => s.id === prevSpec);
      return specObj && specObj.categoryId === nextCategory ? prevSpec : 'todas';
    });
  }, [catalogSpecialties]);

  const addPendingId = (id) => {
    if (!id) return false;
    if (pendingIdsRef.current.has(id)) return false;
    pendingIdsRef.current.add(id);
    setPendingCourseIds(Array.from(pendingIdsRef.current));
    return true;
  };

  const removePendingId = (id) => {
    if (!id) return;
    pendingIdsRef.current.delete(id);
    setPendingCourseIds(Array.from(pendingIdsRef.current));
  };

  const fetchCourses = useCallback(async () => {
    setLoading(true);
    setCoursesError(null);
    try {
      const data = await getCourses();
      setCourses(data);
    } catch (err) {
      console.error("Error al cargar la lista de cursos:", err);
      setCoursesError("No se pudieron cargar los cursos desde Firestore.");
      showToast?.("Error cargando la lista de cursos.", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchCourses();
  }, [fetchCourses]);

  const filteredCourses = useMemo(() => {
    const catalog = { categories: catalogCategories, specialties: catalogSpecialties };
    return courses.filter((c) => {
      const effectiveStatus = c.status || 'active';
      if (statusFilter !== 'todos' && effectiveStatus !== statusFilter) {
        return false;
      }

      if (categoryFilter !== 'todos') {
        const resolvedCat = resolveCourseCategory(c, catalogSpecialties, catalogCategories);
        if (!resolvedCat || resolvedCat.id !== categoryFilter) {
          return false;
        }
      }

      if (specialtyFilter === '__unassigned__') {
        const resolvedSpec = resolveCourseSpecialty(c, catalogSpecialties);
        if (resolvedSpec) return false;
      } else if (specialtyFilter !== 'todas') {
        const resolvedSpec = resolveCourseSpecialty(c, catalogSpecialties);
        if (!resolvedSpec || resolvedSpec.id !== specialtyFilter) {
          return false;
        }
      }

      if (searchTerm.trim() && !courseMatchesSearch(c, searchTerm, catalog)) {
        return false;
      }

      return true;
    });
  }, [courses, searchTerm, categoryFilter, specialtyFilter, statusFilter, catalogCategories, catalogSpecialties]);

  const {
    totalCourses,
    activeCoursesCount,
    inactiveCoursesCount,
    draftCoursesCount,
    totalCoursesCount,
    morningShiftsCount,
    avgCost,
  } = useMemo(() => computeCourseAdminStats(courses), [courses]);

  const handleSaveCourse = async ({
    currentCourse,
    formTitle,
    formCategory,
    formSpecialtyId,
    catalogSpecialties = [],
    catalogCategories = [],
    formShift,
    formInstructor,
    formStartDate,
    formEndDate,
    formSchedules,
    formRequirements,
    formPrice,
    formImage,
    formImageFile,
    formProfile,
    formSyllabus,
    formPayments,
    formStatus
  }) => {
    if (savingCourse) return false;
    if (!rateLimitCheck('save_course', 1500)) {
      showToast?.("Por favor espera un momento antes de enviar de nuevo", "error");
      return false;
    }

    if (formImageFile) {
      const fileCheck = validateCourseImageFile(formImageFile);
      if (!fileCheck.isValid) {
        showToast?.(fileCheck.error, "error");
        return false;
      }
    }

    let derivedCategory = formCategory;
    let validatedSpecialtyId = formSpecialtyId || '';

    if (catalogSpecialties.length > 0 && catalogCategories.length > 0) {
      const specCheck = validateCourseSpecialtySelection(
        validatedSpecialtyId,
        catalogSpecialties,
        catalogCategories,
        currentCourse?.specialtyId || null
      );
      if (!specCheck.isValid) {
        showToast?.(specCheck.error, "error");
        return false;
      }
      derivedCategory = currentCourse?.category && currentCourse?.specialtyId === validatedSpecialtyId
        ? currentCourse.category
        : specCheck.category.id;
    }

    const sanitizedTitle = sanitizePlainText(formTitle);
    const sanitizedInstructor = sanitizePlainText(formInstructor || '');
    const sanitizedReq = sanitizePlainText(formRequirements);
    const sanitizedPrice = sanitizePlainText(formPrice);
    const sanitizedProfile = sanitizePlainText(formProfile);

    const formattedPeriod = (formStartDate && formEndDate)
      ? formatDateRange(formStartDate, formEndDate)
      : formatCourseDate(formStartDate);

    const scheduleText = formatSchedulesToString(formSchedules);

    const courseData = {
      title: sanitizedTitle,
      category: derivedCategory,
      ...(validatedSpecialtyId ? { specialtyId: validatedSpecialtyId } : {}),
      shift: formShift || 'Matutino',
      instructor: sanitizedInstructor,
      startDate: formStartDate,
      endDate: formEndDate,
      formattedPeriod: formattedPeriod,
      schedules: formSchedules,
      schedule: scheduleText,
      requirements: sanitizedReq,
      price: sanitizedPrice,
      image: (formImage || '').trim(),
      ...(currentCourse?.image ? { previousImage: currentCourse.image } : {}),
      profile: sanitizedProfile,
      syllabus: formSyllabus.map(s => sanitizePlainText(s)).filter(s => s !== ''),
      payments: formPayments.filter(p => p.date.trim() !== '' && p.title.trim() !== ''),
      status: formStatus || currentCourse?.status || 'active',
    };

    const validation = validateCourseSchema(courseData, { requireImage: !formImageFile });
    if (!validation.isValid) {
      showToast?.(validation.errors[0], "error");
      return false;
    }

    setSavingCourse(true);

    if (currentCourse) {
      courseData.id = currentCourse.id;
    }

    try {
      const result = await saveCourse(courseData, formImageFile);
      setCourses((prev) => applySavedEntityToList(prev, result, currentCourse));
      if (result?.storageCleanupWarning) {
        showToast?.(`Curso guardado, pero ${result.storageCleanupWarning}`, "error");
      } else {
        showToast?.(currentCourse ? "Curso actualizado con éxito" : "Curso creado con éxito");
      }
      return true;
    } catch (err) {
      console.error("Error guardando el curso:", err);
      showToast?.(err?.message || "Error al guardar el curso", "error");
      return false;
    } finally {
      setSavingCourse(false);
    }
  };

  const handleDeleteCourse = async (id, imageUrl) => {
    if (!addPendingId(id)) return false;
    try {
      const result = await deleteCourse(id, imageUrl);
      setCourses((prev) => applyDeletedEntityFromList(prev, id));
      if (result?.storageCleanupWarning) {
        showToast?.(`Curso eliminado, pero ${result.storageCleanupWarning}`, "error");
      } else {
        showToast?.("Curso eliminado con éxito");
      }
      return true;
    } catch (err) {
      console.error("Error al eliminar el curso:", err);
      showToast?.(err?.message || "Error al eliminar el curso", "error");
      return false;
    } finally {
      removePendingId(id);
    }
  };

  const handleQuickUpdateCourse = async (courseToUpdate) => {
    if (!courseToUpdate?.id || !addPendingId(courseToUpdate.id)) return false;

    const sanitizedPayload = {
      ...courseToUpdate,
      title: sanitizePlainText(courseToUpdate.title || ''),
      price: sanitizePlainText(courseToUpdate.price || ''),
      instructor: sanitizePlainText(courseToUpdate.instructor || ''),
      requirements: sanitizePlainText(courseToUpdate.requirements || ''),
      profile: sanitizePlainText(courseToUpdate.profile || ''),
      previousImage: courseToUpdate.image,
    };

    const validation = validateCourseSchema(sanitizedPayload, { requireImage: true });
    if (!validation.isValid) {
      removePendingId(courseToUpdate.id);
      showToast?.(validation.errors[0], "error");
      return false;
    }

    setSavingCourse(true);
    try {
      const saved = await saveCourse(sanitizedPayload, null);
      setCourses((prev) => applySavedEntityToList(prev, saved, courseToUpdate));
      showToast?.("Curso actualizado con éxito");
      return true;
    } catch (err) {
      console.error("Error en quick update:", err);
      showToast?.(err?.message || "Error al actualizar", "error");
      return false;
    } finally {
      setSavingCourse(false);
      removePendingId(courseToUpdate.id);
    }
  };

  const handleToggleCourseStatus = async (course, nextStatus) => {
    if (!course?.id) return false;
    if (!TOGGLEABLE_COURSE_STATUSES.includes(nextStatus)) {
      showToast?.("Estado inválido: solo se permite active o inactive.", "error");
      return false;
    }
    if (!addPendingId(course.id)) return false;

    try {
      await updateCourseStatus(course.id, nextStatus);
      setCourses((prev) => applyToggledStatusToList(prev, course.id, nextStatus));
      showToast?.(nextStatus === 'active' ? "Curso activado y visible en el sitio público" : "Curso desactivado del sitio público");
      return true;
    } catch (err) {
      console.error("Error cambiando estado del curso:", err);
      showToast?.(err?.message || "Error al cambiar el estado del curso", "error");
      return false;
    } finally {
      removePendingId(course.id);
    }
  };

  return {
    courses,
    loading,
    coursesError,
    savingCourse,
    pendingCourseIds,
    searchTerm,
    setSearchTerm,
    categoryFilter,
    setCategoryFilter,
    specialtyFilter,
    setSpecialtyFilter,
    statusFilter,
    setStatusFilter,
    filteredCourses,
    totalCourses,
    activeCoursesCount,
    inactiveCoursesCount,
    draftCoursesCount,
    totalCoursesCount,
    morningShiftsCount,
    avgCost,
    fetchCourses,
    handleSaveCourse,
    handleDeleteCourse,
    handleQuickUpdateCourse,
    handleToggleCourseStatus
  };
}
