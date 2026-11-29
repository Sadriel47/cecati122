import { useState, useCallback, useMemo } from 'react';
import { useAdminAuth } from '../hooks/admin/useAdminAuth';
import { useAdminData } from '../hooks/useAdminData';
import { useCourses } from '../hooks/useCourses';
import { useCatalog } from '../context/CatalogContext';
import { AUTH_STATES } from '../auth/adminAuthorization';
import { env } from '../config/env';
import { calculateStorageUsageFromData } from '../services/db';
import { AdminHeaderStats } from '../components/admin/AdminHeaderStats';
import { FirebaseQuotaMonitor } from '../components/admin/FirebaseQuotaMonitor';
import { CoursesTab } from '../components/admin/tabs/CoursesTab';
import { CategoriesTab } from '../components/admin/tabs/CategoriesTab';
import { SpecialtiesTab } from '../components/admin/tabs/SpecialtiesTab';
import { PreRegistrationsTab } from '../components/admin/tabs/PreRegistrationsTab';
import { NewsTab } from '../components/admin/tabs/NewsTab';
import { TestimonialsTab } from '../components/admin/tabs/TestimonialsTab';
import { SettingsTab } from '../components/admin/tabs/SettingsTab';
import { CourseModal } from '../components/admin/modals/CourseModal';
import { PostModal } from '../components/admin/modals/PostModal';
import { TestimonialModal } from '../components/admin/modals/TestimonialModal';
import { ConfirmModal } from '../components/admin/modals/ConfirmModal';

export default function Admin() {
  const [toastMessage, setToastMessage] = useState('');
  const [toastType, setToastType] = useState('success');

  const showToast = useCallback((msg, type = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(''), 4000);
  }, []);

  const auth = useAdminAuth({ showToast });
  const {
    authUser,
    isAuthenticated,
    isAdmin,
    authorizationStatus,
    loginEmail,
    setLoginEmail,
    loginPassword,
    setLoginPassword,
    authError,
    submitting,
    authChecking,
    refreshAuthorization,
    handleLoginSubmit,
    handleLogout,
  } = auth;

  if (authChecking || authorizationStatus === AUTH_STATES.LOADING || authorizationStatus === AUTH_STATES.AUTHORIZATION_PENDING) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-gray-50 dark:bg-gray-900">
        <i className="ri-loader-4-line ri-spin text-4xl text-cecati"></i>
        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">
          Verificando sesión y permisos administrativos...
        </p>
      </div>
    );
  }

  if (!isAuthenticated || authorizationStatus === AUTH_STATES.UNAUTHENTICATED) {
    return (
      <main className="main pt-32 pb-20 bg-gray-50 dark:bg-gray-900 min-h-screen flex items-center justify-center px-4">
        <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-3xl p-8 shadow-2xl border border-gray-100 dark:border-gray-700 space-y-6">
          <div className="text-center space-y-2">
            <div className="w-16 h-16 rounded-2xl bg-cecati text-white flex items-center justify-center font-black text-2xl mx-auto shadow-lg shadow-red-900/30">
              <i className="ri-shield-keyhole-line"></i>
            </div>
            <h2 className="text-2xl font-black text-gray-900 dark:text-white">Acceso Administrativo</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Ingresa tus credenciales para administrar el CECATI 122.</p>
          </div>

          {authError && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs font-bold text-red-600 dark:text-red-300 flex items-center gap-2">
              <i className="ri-error-warning-line text-lg"></i>
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="text-xs font-bold text-gray-700 dark:text-gray-300 block mb-1">Correo Electrónico</label>
              <input
                type="email"
                required
                placeholder="correo@cecati122.edu.mx"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-gray-700 dark:text-gray-300 block mb-1">Contraseña</label>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 rounded-xl bg-cecati hover:bg-cecati-hover text-white font-extrabold text-sm shadow-xl shadow-red-900/30 hover:shadow-red-900/50 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <i className="ri-login-box-line text-lg"></i>
              <span>{submitting ? 'Verificando...' : 'Iniciar Sesión'}</span>
            </button>
          </form>
        </div>
      </main>
    );
  }

  if (authorizationStatus === AUTH_STATES.AUTHORIZATION_ERROR) {
    return (
      <main className="main pt-32 pb-20 bg-gray-50 dark:bg-gray-900 min-h-screen flex items-center justify-center px-4">
        <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-3xl p-8 shadow-2xl border border-amber-200 dark:border-amber-800 space-y-5 text-center">
          <div className="w-16 h-16 rounded-2xl bg-amber-500 text-white flex items-center justify-center text-2xl mx-auto shadow-lg">
            <i className="ri-wifi-off-line"></i>
          </div>
          <h2 className="text-xl font-black text-gray-900 dark:text-white">Error al verificar autorización</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            No fue posible comprobar los permisos administrativos de tu sesión. Verifica tu conexión e inténtalo de nuevo.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={refreshAuthorization}
              className="flex-1 py-3 rounded-xl bg-cecati hover:bg-cecati-hover text-white font-bold text-xs cursor-pointer"
            >
              Reintentar verificación
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 py-3 rounded-xl bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 font-bold text-xs cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (authorizationStatus !== AUTH_STATES.AUTHORIZED || !isAdmin) {
    return (
      <main className="main pt-32 pb-20 bg-gray-50 dark:bg-gray-900 min-h-screen flex items-center justify-center px-4">
        <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-3xl p-8 shadow-2xl border border-red-200 dark:border-red-900 space-y-5 text-center">
          <div className="w-16 h-16 rounded-2xl bg-red-600 text-white flex items-center justify-center text-2xl mx-auto shadow-lg">
            <i className="ri-shield-cross-line"></i>
          </div>
          <h2 className="text-xl font-black text-gray-900 dark:text-white">Acceso Denegado</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            La cuenta <span className="font-bold text-gray-700 dark:text-gray-200">{authUser?.email || 'actual'}</span> no cuenta con permisos administrativos autorizados para acceder a este panel.
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full py-3 rounded-xl bg-gray-900 dark:bg-gray-700 hover:bg-red-600 text-white font-bold text-xs transition-colors cursor-pointer"
          >
            Cerrar sesión
          </button>
        </div>
      </main>
    );
  }

  return (
    <AdminDashboard
      toastMessage={toastMessage}
      toastType={toastType}
      showToast={showToast}
      auth={auth}
    />
  );
}

function AdminDashboard({ toastMessage, toastType, showToast, auth }) {
  const { isFirebase, handleLogout, capabilities = {} } = auth;
  const adminData = useAdminData({ showToast, isAuthorized: true });
  const {
    storageInfo, fetchStorageInfo,
    adminTab, setAdminTab, confirmModal, setConfirmModal,
    registrations, setRegistrations, loadingRegs, regsError, fetchRegistrations,
    handleRegistrationStatusChange, posts, loadingPosts, postsError, fetchPosts,
    isPostModalOpen, currentPost, savingPost, openPostModal, closePostModal, handleSavePost,
    handleTogglePostStatus, handleDeletePost, postTitle, setPostTitle, postSlug, setPostSlug, postExcerpt, setPostExcerpt,
    postContent, setPostContent, postCategory, setPostCategory, postImage, setPostImage,
    setPostImageFile, postAuthor, setPostAuthor, postStatus, setPostStatus, postPinned, setPostPinned,
    postPublishedAt, setPostPublishedAt, postTags, setPostTags, testimonials, loadingTestimonials,
    testimonialsError, fetchTestimonials,
    isTestimonialModalOpen, currentTestimonial, savingTestimonial, openTestimonialModal,
    closeTestimonialModal, handleSaveTestimonial, handleToggleTestimonialStatus,
    handleDeleteTestimonial, tStudentName, setTStudentName, tRoleOrCourse, setTRoleOrCourse,
    tTitle, setTTitle, tComment, setTComment, tRating, setTRating, tStatus, setTStatus,
    tAvatar, setTAvatar, setTAvatarFile
  } = adminData;

  const {
    categories: catalogCategories,
    specialties: catalogSpecialties,
    activeSpecialties: catalogActiveSpecialties,
    resolveCourseSpecialty,
  } = useCatalog();

  // Custom hook para Cursos
  const {
    courses: allCourses,
    loading: loadingCourses, coursesError, savingCourse, pendingCourseIds,
    searchTerm, setSearchTerm,
    categoryFilter, setCategoryFilter,
    specialtyFilter, setSpecialtyFilter,
    statusFilter, setStatusFilter,
    filteredCourses,
    totalCourses, inactiveCoursesCount, draftCoursesCount, totalCoursesCount,
    morningShiftsCount, avgCost,
    fetchCourses, handleSaveCourse, handleDeleteCourse, handleQuickUpdateCourse,
    handleToggleCourseStatus
  } = useCourses({
    showToast,
    catalogCategories,
    catalogSpecialties,
  });

  const computedStorageInfo = useMemo(() => (
    calculateStorageUsageFromData(
      {
        courses: allCourses,
        posts,
        registrations,
        testimonials,
      },
      {
        collectionStates: {
          courses: { loading: loadingCourses, error: coursesError },
          posts: { loading: loadingPosts, error: postsError },
          registrations: { loading: loadingRegs, error: regsError },
          testimonials: { loading: loadingTestimonials, error: testimonialsError },
        },
      }
    )
  ), [
    allCourses, posts, registrations, testimonials,
    loadingCourses, coursesError, loadingPosts, postsError,
    loadingRegs, regsError, loadingTestimonials, testimonialsError,
  ]);

  const effectiveStorageInfo = computedStorageInfo || storageInfo;

  // Estado del Modal de Cuotas de Firebase
  const [isQuotaModalOpen, setIsQuotaModalOpen] = useState(false);

  // Estado Local del Modal de Curso
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentCourse, setCurrentCourse] = useState(null);
  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState('tecnologia');
  const [formSpecialtyId, setFormSpecialtyId] = useState('');
  const [formShift, setFormShift] = useState('Matutino');
  const [formInstructor, setFormInstructor] = useState('');
  const [formStartDate, setFormStartDate] = useState('');
  const [formEndDate, setFormEndDate] = useState('');
  const [formSchedules, setFormSchedules] = useState([{ days: ['Lunes', 'Martes', 'Miércoles', 'Jueves'], startTime: '08:00', endTime: '13:00' }]);
  const [formRequirements, setFormRequirements] = useState('CURP y acta de nacimiento');
  const [formPrice, setFormPrice] = useState('');
  const [formImage, setFormImage] = useState('');
  const [formImageFile, setFormImageFile] = useState(null);
  const [formProfile, setFormProfile] = useState('');
  const [formSyllabus, setFormSyllabus] = useState(['']);
  const [formPayments, setFormPayments] = useState([{ date: '', title: '', desc: '' }]);
  const [formStatus, setFormStatus] = useState('active');

  const handleToggleScheduleDay = (idx, dayId) => {
    const updated = [...formSchedules];
    const curr = updated[idx].days || [];
    updated[idx].days = curr.includes(dayId) ? curr.filter(d => d !== dayId) : [...curr, dayId];
    setFormSchedules(updated);
  };
  const handleUpdateScheduleTime = (idx, field, val) => {
    const updated = [...formSchedules];
    updated[idx] = { ...updated[idx], [field]: val };
    setFormSchedules(updated);
  };
  const handleAddScheduleRule = () => setFormSchedules([...formSchedules, { days: [], startTime: '08:00', endTime: '13:00' }]);
  const handleRemoveScheduleRule = (idx) => {
    const updated = formSchedules.filter((_, i) => i !== idx);
    setFormSchedules(updated.length ? updated : [{ days: [], startTime: '08:00', endTime: '13:00' }]);
  };
  const handleAddSyllabusField = () => setFormSyllabus([...formSyllabus, '']);
  const handleRemoveSyllabusField = (idx) => setFormSyllabus(formSyllabus.filter((_, i) => i !== idx).concat(formSyllabus.length === 1 ? [''] : []));
  const handleSyllabusChange = (idx, val) => {
    const updated = [...formSyllabus];
    updated[idx] = val;
    setFormSyllabus(updated);
  };

  const openCourseModal = useCallback((course = null) => {
    setCurrentCourse(course);
    setFormImageFile(null);
    if (course) {
      const resolvedSpec = resolveCourseSpecialty(course);
      setFormTitle(course.title || '');
      setFormCategory(course.category || resolvedSpec?.categoryId || 'tecnologia');
      setFormSpecialtyId(course.specialtyId || resolvedSpec?.id || '');
      setFormShift(course.shift || 'Matutino');
      setFormInstructor(course.instructor || '');
      setFormStartDate(course.startDate || '');
      setFormEndDate(course.endDate || '');
      setFormSchedules(course.schedules?.length ? course.schedules : [{ days: ['Lunes', 'Martes', 'Miércoles', 'Jueves'], startTime: '08:00', endTime: '13:00' }]);
      setFormRequirements(course.requirements || 'CURP y acta de nacimiento');
      setFormPrice(course.price || '');
      setFormImage(course.image || '');
      setFormProfile(course.profile || '');
      setFormSyllabus(course.syllabus?.length ? [...course.syllabus] : ['']);
      setFormPayments(course.payments?.length ? [...course.payments] : [{ date: '', title: '', desc: '' }]);
      setFormStatus(course.status || 'active');
    } else {
      const defaultSpec = catalogActiveSpecialties[0];
      setFormTitle('');
      setFormCategory(defaultSpec?.categoryId || 'tecnologia');
      setFormSpecialtyId(defaultSpec?.id || '');
      setFormShift('Matutino'); setFormInstructor(''); setFormStartDate(''); setFormEndDate('');
      setFormSchedules([{ days: ['Lunes', 'Martes', 'Miércoles', 'Jueves'], startTime: '08:00', endTime: '13:00' }]);
      setFormRequirements('CURP y acta de nacimiento'); setFormPrice(''); setFormImage(''); setFormProfile('');
      setFormSyllabus(['']); setFormPayments([{ date: '', title: '', desc: '' }]);
      setFormStatus('active');
    }
    setIsModalOpen(true);
  }, [resolveCourseSpecialty, catalogActiveSpecialties]);

  const closeCourseModal = () => { setIsModalOpen(false); setCurrentCourse(null); setFormImageFile(null); };

  const handleSaveCourseSubmit = async (e) => {
    e.preventDefault();
    const success = await handleSaveCourse({
      currentCourse,
      formTitle,
      formCategory,
      formSpecialtyId,
      catalogSpecialties,
      catalogCategories,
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
    });
    if (success) closeCourseModal();
  };

  const handleDeleteCourseClick = useCallback((id, title, imageUrl = null) => {
    setConfirmModal({
      open: true,
      title: '¿Eliminar Curso?',
      message: `¿Estás seguro de eliminar el curso "${title}"?`,
      actionText: 'Eliminar Curso',
      onConfirm: async () => { await handleDeleteCourse(id, imageUrl); }
    });
  }, [handleDeleteCourse, setConfirmModal]);

  return (
    <main className="main pt-28 pb-16 bg-gray-50 dark:bg-gray-900 min-h-screen transition-colors duration-300">
      {/* Toast Alert */}
      {toastMessage && (
        <div className={`fixed bottom-6 right-6 z-50 px-5 py-3 rounded-2xl shadow-2xl text-white font-bold text-sm flex items-center gap-2 animate-fade-in ${toastType === 'error' ? 'bg-red-600' : 'bg-emerald-600'}`}>
          <i className={toastType === 'error' ? 'ri-error-warning-line text-lg' : 'ri-checkbox-circle-line text-lg'}></i>
          <span>{toastMessage}</span>
        </div>
      )}

      <div className="max-w-6xl mx-auto px-4 space-y-6">
        {/* Header Superior */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-gray-200 dark:border-gray-700">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white tracking-tight">
              Panel de Administración
            </h1>
            <div className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1 flex flex-wrap items-center gap-2">
              <span>CECATI 122 • Gestión en tiempo real</span>
              <button
                type="button"
                onClick={() => setIsQuotaModalOpen(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold transition-all cursor-pointer hover:ring-2 hover:ring-offset-1 ${
                  isFirebase
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 hover:ring-emerald-500'
                    : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 hover:ring-amber-500'
                }`}
                title="Haz clic para ver almacenamiento y cuotas"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isFirebase ? 'bg-emerald-500' : 'bg-amber-500'}`}></span>
                <span>{isFirebase ? (env.useEmulators ? 'Emulador Local' : 'Firebase Producción') : 'Offline Mode'}</span>
                <i className="ri-information-line text-[11px] opacity-80"></i>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              onClick={() => openCourseModal()}
              className="px-5 py-2.5 rounded-xl bg-cecati hover:bg-cecati-hover text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-red-900/20 hover:shadow-red-900/40 transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <i className="ri-add-circle-fill text-base"></i>
              <span>+ Nuevo Curso</span>
            </button>
            <button
              onClick={handleLogout}
              className="px-3.5 py-2.5 rounded-xl bg-gray-200 dark:bg-gray-700 hover:bg-red-600 hover:text-white text-gray-700 dark:text-gray-300 font-bold text-xs transition-colors flex items-center gap-1 cursor-pointer shrink-0"
              title="Cerrar sesión"
            >
              <span>Salir</span>
              <i className="ri-logout-box-r-line"></i>
            </button>
          </div>
        </div>

        {/* 2. OPTIMIZACIÓN DE LA NAVEGACIÓN: Pestañas fijas en la parte superior con badges minimalistas */}
        <div className="sticky top-20 z-30 bg-gray-50/90 dark:bg-gray-900/90 backdrop-blur-md py-1 -my-1 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-1">
            <button
              onClick={() => setAdminTab('courses')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'courses'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-book-open-line text-sm"></i>
              <span>Catálogo de Cursos</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'courses' ? 'bg-white/20 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
                {totalCourses}
              </span>
            </button>

            <button
              onClick={() => setAdminTab('registrations')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'registrations'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-user-add-line text-sm"></i>
              <span>Solicitudes</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'registrations' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'}`}>
                {registrations.length}
              </span>
            </button>

            <button
              onClick={() => setAdminTab('posts')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'posts'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-newspaper-line text-sm"></i>
              <span>Noticias</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'posts' ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300'}`}>
                {posts.length}
              </span>
            </button>

            <button
              onClick={() => setAdminTab('testimonials')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'testimonials'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-chat-quote-line text-sm"></i>
              <span>Testimonios</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'testimonials' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'}`}>
                {testimonials.length}
              </span>
            </button>

            <button
              onClick={() => setAdminTab('categories')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'categories'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-folder-3-line text-sm"></i>
              <span>Categorías</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'categories' ? 'bg-white/20 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
                {catalogCategories.length}
              </span>
            </button>

            <button
              onClick={() => setAdminTab('specialties')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                adminTab === 'specialties'
                  ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
              }`}
            >
              <i className="ri-bookmark-line text-sm"></i>
              <span>Especialidades</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${adminTab === 'specialties' ? 'bg-white/20 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
                {catalogSpecialties.length}
              </span>
            </button>

            {capabilities.canManageSettings && (
              <button
                onClick={() => setAdminTab('settings')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  adminTab === 'settings'
                    ? 'bg-cecati text-white shadow-md shadow-red-900/20'
                    : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700/60'
                }`}
              >
                <i className="ri-settings-4-line text-sm"></i>
                <span>Enlaces y Contacto</span>
              </button>
            )}
          </div>
        </div>

        {/* 1. BARRA SUPERIOR DE KPIS COMPACTA Y HORIZONTAL */}
        <AdminHeaderStats
          totalCourses={totalCourses}
          inactiveCoursesCount={inactiveCoursesCount}
          draftCoursesCount={draftCoursesCount}
          totalCoursesCount={totalCoursesCount}
          morningShiftsCount={morningShiftsCount}
          avgCost={avgCost}
          onOpenQuotaModal={() => setIsQuotaModalOpen(true)}
          storageInfo={effectiveStorageInfo}
          isFirebase={isFirebase}
        />

        {/* VISTAS DE PESTAÑAS */}
        {adminTab === 'courses' && (
          <CoursesTab
            courses={filteredCourses}
            totalLoadedCourses={allCourses.length}
            loading={loadingCourses}
            error={coursesError}
            onRetry={fetchCourses}
            pendingCourseIds={pendingCourseIds}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            categoryFilter={categoryFilter}
            setCategoryFilter={setCategoryFilter}
            specialtyFilter={specialtyFilter}
            setSpecialtyFilter={setSpecialtyFilter}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            catalogCategories={catalogCategories}
            catalogSpecialties={catalogSpecialties}
            onEditCourse={openCourseModal}
            onDeleteCourse={capabilities.canDeleteCourses ? handleDeleteCourseClick : null}
            onCreateCourse={() => openCourseModal()}
            onQuickUpdate={handleQuickUpdateCourse}
            onToggleCourseStatus={handleToggleCourseStatus}
          />
        )}

        {adminTab === 'registrations' && (
          <PreRegistrationsTab
            registrations={registrations}
            setRegistrations={setRegistrations}
            loadingRegs={loadingRegs}
            onRefresh={() => fetchRegistrations({ forceRefresh: true })}
            onStatusChange={handleRegistrationStatusChange}
            canPurge={Boolean(capabilities.canPurgeRegistrations)}
            showToast={showToast}
          />
        )}

        {adminTab === 'posts' && (
          <NewsTab
            posts={posts}
            loadingPosts={loadingPosts}
            error={postsError}
            onRetry={fetchPosts}
            onRefresh={() => fetchPosts({ forceRefresh: true })}
            onOpenPostModal={openPostModal}
            onTogglePostStatus={handleTogglePostStatus}
            onDeletePost={handleDeletePost}
          />
        )}

        {adminTab === 'testimonials' && (
          <TestimonialsTab
            testimonials={testimonials}
            loadingTestimonials={loadingTestimonials}
            error={testimonialsError}
            onRetry={fetchTestimonials}
            onRefresh={() => fetchTestimonials({ forceRefresh: true })}
            onOpenTestimonialModal={openTestimonialModal}
            onToggleTestimonialStatus={handleToggleTestimonialStatus}
            onDeleteTestimonial={handleDeleteTestimonial}
          />
        )}

        {adminTab === 'categories' && (
          <CategoriesTab showToast={showToast} setConfirmModal={setConfirmModal} canDelete={Boolean(capabilities.canDeleteCategories)} />
        )}

        {adminTab === 'specialties' && (
          <SpecialtiesTab showToast={showToast} setConfirmModal={setConfirmModal} canDelete={Boolean(capabilities.canDeleteSpecialties)} />
        )}

        {adminTab === 'settings' && capabilities.canManageSettings && (
          <SettingsTab showToast={showToast} />
        )}

      </div>

      {/* MODAL DE MONITOR DE ALMACENAMIENTO Y CUOTAS DE FIREBASE */}
      <FirebaseQuotaMonitor
        isOpen={isQuotaModalOpen}
        onClose={() => setIsQuotaModalOpen(false)}
        storageInfo={effectiveStorageInfo}
        onRefresh={() => fetchStorageInfo({ courses: allCourses, posts, registrations, testimonials })}
      />


      {/* MODALES INDEPENDIENTES */}
      <CourseModal
        isOpen={isModalOpen}
        currentCourse={currentCourse}
        savingCourse={savingCourse}
        onClose={closeCourseModal}
        onSubmit={handleSaveCourseSubmit}
        formTitle={formTitle} setFormTitle={setFormTitle}
        formCategory={formCategory} setFormCategory={setFormCategory}
        formSpecialtyId={formSpecialtyId} setFormSpecialtyId={setFormSpecialtyId}
        formShift={formShift} setFormShift={setFormShift}
        formInstructor={formInstructor} setFormInstructor={setFormInstructor}
        formStartDate={formStartDate} setFormStartDate={setFormStartDate}
        formEndDate={formEndDate} setFormEndDate={setFormEndDate}
        formSchedules={formSchedules}
        setFormSchedules={setFormSchedules}
        handleAddScheduleRule={handleAddScheduleRule}
        handleRemoveScheduleRule={handleRemoveScheduleRule}
        handleToggleScheduleDay={handleToggleScheduleDay}
        handleUpdateScheduleTime={handleUpdateScheduleTime}
        formRequirements={formRequirements} setFormRequirements={setFormRequirements}
        formPrice={formPrice} setFormPrice={setFormPrice}
        formImage={formImage} setFormImage={setFormImage}
        formImageFile={formImageFile} setFormImageFile={setFormImageFile}
        formStatus={formStatus} setFormStatus={setFormStatus}
        formProfile={formProfile} setFormProfile={setFormProfile}
        formSyllabus={formSyllabus}
        handleAddSyllabusField={handleAddSyllabusField}
        handleRemoveSyllabusField={handleRemoveSyllabusField}
        handleSyllabusChange={handleSyllabusChange}
      />

      <TestimonialModal
        isOpen={isTestimonialModalOpen}
        currentTestimonial={currentTestimonial}
        savingTestimonial={savingTestimonial}
        onClose={closeTestimonialModal}
        onSubmit={handleSaveTestimonial}
        tStudentName={tStudentName} setTStudentName={setTStudentName}
        tRoleOrCourse={tRoleOrCourse} setTRoleOrCourse={setTRoleOrCourse}
        tTitle={tTitle} setTTitle={setTTitle}
        tComment={tComment} setTComment={setTComment}
        tRating={tRating} setTRating={setTRating}
        tStatus={tStatus} setTStatus={setTStatus}
        tAvatar={tAvatar} setTAvatar={setTAvatar}
        setTAvatarFile={setTAvatarFile}
      />

      <PostModal
        isOpen={isPostModalOpen}
        currentPost={currentPost}
        savingPost={savingPost}
        onClose={closePostModal}
        onSubmit={handleSavePost}
        postTitle={postTitle} setPostTitle={setPostTitle}
        postSlug={postSlug} setPostSlug={setPostSlug}
        postCategory={postCategory} setPostCategory={setPostCategory}
        postAuthor={postAuthor} setPostAuthor={setPostAuthor}
        postStatus={postStatus} setPostStatus={setPostStatus}
        postPublishedAt={postPublishedAt} setPostPublishedAt={setPostPublishedAt}
        postPinned={postPinned} setPostPinned={setPostPinned}
        postExcerpt={postExcerpt} setPostExcerpt={setPostExcerpt}
        postImage={postImage} setPostImage={setPostImage} setPostImageFile={setPostImageFile}
        postContent={postContent} setPostContent={setPostContent}
        postTags={postTags} setPostTags={setPostTags}
      />

      <ConfirmModal confirmModal={confirmModal} setConfirmModal={setConfirmModal} />
    </main>
  );
}
