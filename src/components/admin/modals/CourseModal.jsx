import { useState, useEffect, useMemo } from 'react';
import { useCatalog } from '../../../context/CatalogContext';
import { validateCourseSpecialtySelection } from '../../../utils/catalogUtils';
import { validateCourseImageFile, isValidImageSrc } from '../../../utils/imageUtils';
import { SmartImage } from '../../common/SmartImage';
import { ScheduleSelector } from './ScheduleSelector';
import { SyllabusEditor } from './SyllabusEditor';

export function CourseModal({
  isOpen,
  currentCourse,
  savingCourse,
  onClose,
  onSubmit,

  // Form states
  formTitle,
  setFormTitle,
  formCategory,
  setFormCategory,
  formSpecialtyId,
  setFormSpecialtyId,
  formShift,
  setFormShift,
  formInstructor,
  setFormInstructor,
  formStartDate,
  setFormStartDate,
  formEndDate,
  setFormEndDate,
  formSchedules,
  setFormSchedules,
  handleAddScheduleRule,
  handleRemoveScheduleRule,
  handleToggleScheduleDay,
  handleUpdateScheduleTime,
  formRequirements,
  setFormRequirements,
  formPrice,
  setFormPrice,
  formImage,
  setFormImage,
  formImageFile,
  setFormImageFile,
  formStatus,
  setFormStatus,
  formProfile,
  setFormProfile,
  formSyllabus,
  handleAddSyllabusField,
  handleRemoveSyllabusField,
  handleSyllabusChange
}) {
  const {
    categories,
    activeCategories,
    specialties,
    activeSpecialties,
    getCategoryById,
    getSpecialtyById,
    resolveCourseCategory,
  } = useCatalog();

  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [specialtyError, setSpecialtyError] = useState('');
  const [imageError, setImageError] = useState('');
  const [filePreviewUrl, setFilePreviewUrl] = useState('');

  useEffect(() => {
    if (!formImageFile) {
      setFilePreviewUrl('');
      return;
    }
    const objUrl = URL.createObjectURL(formImageFile);
    setFilePreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [formImageFile]);

  useEffect(() => {
    if (!isOpen) return;
    setSpecialtyError('');

    if (formSpecialtyId) {
      const spec = getSpecialtyById(formSpecialtyId);
      if (spec?.categoryId) {
        setSelectedCategoryId(spec.categoryId);
        return;
      }
    }

    if (currentCourse) {
      const resolvedCat = resolveCourseCategory(currentCourse);
      if (resolvedCat) {
        setSelectedCategoryId(resolvedCat.id);
        return;
      }
    }

    const firstActiveCat = activeCategories[0]?.id || '';
    setSelectedCategoryId(firstActiveCat);
  }, [isOpen, formSpecialtyId, currentCourse, activeCategories, getSpecialtyById, resolveCourseCategory]);

  const availableSpecialties = useMemo(() => {
    const list = activeSpecialties.filter((s) => s.categoryId === selectedCategoryId);
    if (
      currentCourse?.specialtyId &&
      !list.some((s) => s.id === currentCourse.specialtyId)
    ) {
      const currentSpec = getSpecialtyById(currentCourse.specialtyId);
      if (currentSpec && currentSpec.categoryId === selectedCategoryId) {
        return [currentSpec, ...list];
      }
    }
    return list;
  }, [activeSpecialties, selectedCategoryId, currentCourse, getSpecialtyById]);

  if (!isOpen) return null;

  const handleCategorySelect = (catId) => {
    setSelectedCategoryId(catId);
    setSpecialtyError('');
    const specsInCat = activeSpecialties.filter((s) => s.categoryId === catId);
    const nextSpecId = specsInCat[0]?.id || '';
    setFormSpecialtyId?.(nextSpecId);
    if (setFormCategory && catId) {
      setFormCategory(catId);
    }
  };

  const handleSpecialtySelect = (specId) => {
    setSpecialtyError('');
    setFormSpecialtyId?.(specId);
    const spec = getSpecialtyById(specId);
    if (spec && setFormCategory) {
      setFormCategory(spec.categoryId);
    }
  };

  const handleImageFileChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setImageError('');
      setFormImageFile?.(null);
      return;
    }
    const check = validateCourseImageFile(file);
    if (!check.isValid) {
      setImageError(check.error);
      setFormImageFile?.(null);
      e.target.value = '';
      return;
    }
    setImageError('');
    setFormImageFile?.(file);
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    const check = validateCourseSpecialtySelection(
      formSpecialtyId,
      specialties,
      categories,
      currentCourse?.specialtyId || null
    );
    if (!check.isValid) {
      setSpecialtyError(check.error);
      return;
    }
    if (!formImageFile && (!formImage || !isValidImageSrc(formImage))) {
      setImageError('Ingresa una URL de imagen válida o selecciona un archivo JPG, PNG o WebP.');
      return;
    }
    setSpecialtyError('');
    setImageError('');
    onSubmit(e);
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
      <div className="relative w-full max-w-4xl bg-white dark:bg-gray-800 rounded-3xl overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700 flex flex-col max-h-[92vh] my-auto">

        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-cecati text-white flex items-center justify-center font-bold">
              <i className={currentCourse ? 'ri-edit-line' : 'ri-add-line'}></i>
            </div>
            <h3 className="text-xl font-extrabold text-gray-900 dark:text-white">
              {currentCourse ? `Editar Curso: ${currentCourse.title}` : 'Agregar Nuevo Curso al Catálogo'}
            </h3>
          </div>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 hover:bg-red-600 hover:text-white text-gray-700 dark:text-gray-300 transition-colors flex items-center justify-center text-lg cursor-pointer"
          >
            <i className="ri-close-line"></i>
          </button>
        </div>

        {/* Modal Form Content */}
        <form onSubmit={handleFormSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">

          {/* Scrollable Form Body */}
          <div className="p-6 sm:p-8 overflow-y-auto space-y-6 text-gray-700 dark:text-gray-300 text-xs sm:text-sm flex-1 custom-scrollbar">

            {/* Fila 1: Título del Curso y Costo */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2 space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Título del Curso *</label>
                <input
                  type="text"
                  placeholder="Ej. Mantenimiento Automotriz y Diagnóstico"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Costo de Inversión *</label>
                <input
                  type="text"
                  placeholder="Ej. $1,200 MXN"
                  value={formPrice}
                  onChange={(e) => setFormPrice(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                />
              </div>
            </div>

            {/* Fila 2: Categoría, Especialidad, Turno, Profesor(a) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Categoría *</label>
                <select
                  value={selectedCategoryId}
                  onChange={(e) => handleCategorySelect(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                >
                  <option value="">Selecciona una categoría...</option>
                  {(() => {
                    const currentCat = selectedCategoryId ? getCategoryById(selectedCategoryId) : null;
                    if (currentCat && !currentCat.active) {
                      return (
                        <option value={currentCat.id} disabled>
                          {currentCat.name} (Inactiva)
                        </option>
                      );
                    }
                    return null;
                  })()}
                  {activeCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Especialidad *</label>
                <select
                  value={formSpecialtyId || ''}
                  onChange={(e) => handleSpecialtySelect(e.target.value)}
                  required
                  className={`w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border text-sm focus:outline-none focus:ring-2 focus:ring-cecati ${
                    specialtyError ? 'border-red-500' : 'border-gray-200 dark:border-gray-600'
                  }`}
                >
                  <option value="">Selecciona una especialidad...</option>
                  {availableSpecialties.map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.name}{!spec.active ? ' (Inactiva)' : ''}{spec.provisional ? ' [Provisional]' : ''}
                    </option>
                  ))}
                </select>
                {specialtyError && (
                  <p className="text-[11px] font-bold text-red-600 dark:text-red-400">{specialtyError}</p>
                )}
                {currentCourse && !currentCourse.specialtyId && currentCourse.category && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Curso legacy (categoría previa: <span className="font-mono">{currentCourse.category}</span>). Selecciona la especialidad correspondiente.
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Turno *</label>
                <select
                  value={formShift}
                  onChange={(e) => setFormShift(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                >
                  <option value="Matutino">Matutino</option>
                  <option value="Vespertino">Vespertino</option>
                  <option value="Sabatino">Sabatino</option>
                  <option value="Dominical">Dominical</option>
                  <option value="Mixto / Fin de Semana">Mixto / Fin de Semana</option>
                  <option value="Especial / Flexible">Especial / Flexible</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                  <i className="ri-user-star-line text-cecati"></i>
                  <span>Profesor(a) / Instructor(a)</span>
                </label>
                <input
                  type="text"
                  placeholder="Ej. Ing. Juan Morales"
                  value={formInstructor}
                  onChange={(e) => setFormInstructor(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Estado del Curso *</label>
                <select
                  value={formStatus || 'active'}
                  onChange={(e) => setFormStatus?.(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                >
                  <option value="active">Activo (Visible en sitio público)</option>
                  <option value="inactive">Inactivo (Oculto en sitio público)</option>
                  {currentCourse?.status === 'draft' && (
                    <option value="draft" disabled>Borrador (Privado)</option>
                  )}
                </select>
              </div>
            </div>

            {/* Fila 3: Fecha Inicio y Fecha Término */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Fecha de Inicio *</label>
                <input
                  type="date"
                  value={formStartDate}
                  onChange={(e) => setFormStartDate(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati [color-scheme:dark]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Fecha de Término</label>
                <input
                  type="date"
                  value={formEndDate}
                  min={formStartDate}
                  onChange={(e) => setFormEndDate(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati [color-scheme:dark]"
                />
              </div>
            </div>

            {/* Selector Estructurado de Horarios (Full-Width Minimalista) */}
            <ScheduleSelector
              formSchedules={formSchedules}
              setFormSchedules={setFormSchedules}
              onAddRule={handleAddScheduleRule}
              onRemoveRule={handleRemoveScheduleRule}
              onToggleDay={handleToggleScheduleDay}
              onUpdateTime={handleUpdateScheduleTime}
            />

            {/* Requirements & Image (Cloud Storage Upload + URL Option) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white">Requisitos de Ingreso</label>
                <input
                  type="text"
                  placeholder="Ej. Copia de Acta, CURP, Comp. estudios/domicilio, 2 fotos y pago Banorte 1056897860"
                  value={formRequirements}
                  onChange={(e) => setFormRequirements(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
                />
              </div>

              {/* Imagen de Portada (Archivo local o URL externa) */}
              <div className="space-y-2">
                <label className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                  <i className="ri-image-line text-cecati"></i>
                  <span>Imagen de Portada (Subir archivo o URL) *</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={savingCourse}
                    onChange={handleImageFileChange}
                    className="text-xs file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-cecati file:text-white hover:file:bg-cecati-hover cursor-pointer disabled:opacity-50"
                  />
                  {formImageFile && (
                    <button
                      type="button"
                      onClick={() => {
                        setFormImageFile?.(null);
                        setImageError('');
                      }}
                      className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                    >
                      Quitar archivo
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  placeholder="O pega una URL externa válida (https://...)"
                  value={formImage}
                  onChange={(e) => {
                    setImageError('');
                    setFormImage(e.target.value);
                  }}
                  className="w-full px-4 py-2 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-xs focus:outline-none focus:ring-2 focus:ring-cecati"
                />

                {imageError && (
                  <p className="text-[11px] font-bold text-red-600 dark:text-red-400">{imageError}</p>
                )}

                {(filePreviewUrl || formImage) && (
                  <div className="flex items-center gap-3 p-2 rounded-xl bg-gray-50 dark:bg-gray-700/50 border border-gray-200 dark:border-gray-600">
                    <SmartImage
                      src={filePreviewUrl || formImage}
                      alt={formTitle || 'Vista previa del curso'}
                      className="w-16 h-12 object-cover rounded-lg border border-gray-200 dark:border-gray-600 shrink-0"
                      fallbackClassName="w-16 h-12 rounded-lg border border-gray-200 dark:border-gray-600 shrink-0"
                    />
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                      {formImageFile ? `Archivo seleccionado: ${formImageFile.name}` : 'Vista previa de URL actual'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Perfil de Egreso */}
            <div className="space-y-1">
              <label className="font-bold text-gray-900 dark:text-white">Perfil de Egreso / ¿Qué aprenderá el alumno?</label>
              <textarea
                placeholder="Describe las competencias profesionales obtenidas al finalizar el curso..."
                value={formProfile}
                onChange={(e) => setFormProfile(e.target.value)}
                rows="3"
                required
                className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-cecati"
              />
            </div>

            {/* Temario (Syllabus) Builder */}
            <SyllabusEditor
              formSyllabus={formSyllabus}
              onAddModule={handleAddSyllabusField}
              onRemoveModule={handleRemoveSyllabusField}
              onChangeModule={handleSyllabusChange}
            />

          </div>

          {/* Modal Footer Actions - Fixed Always Visible */}
          <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/95 backdrop-blur-sm shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold text-xs hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="submit"
              disabled={savingCourse}
              className="px-7 py-2.5 rounded-full bg-cecati hover:bg-cecati-hover text-white font-extrabold text-xs sm:text-sm shadow-xl shadow-red-900/30 hover:shadow-red-900/50 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {savingCourse ? (
                <>
                  <i className="ri-loader-4-line ri-spin"></i>
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <i className="ri-save-line"></i>
                  <span>{currentCourse ? 'Guardar Cambios' : 'Guardar y Publicar Curso'}</span>
                </>
              )}
            </button>
          </div>

        </form>
      </div>
    </div>
  );
}
