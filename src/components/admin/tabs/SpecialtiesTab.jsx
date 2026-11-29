import { useState, useMemo } from 'react';
import { useCatalog } from '../../../context/CatalogContext';
import {
  createSpecialty,
  updateSpecialty,
  reassignSpecialtyCategory,
  toggleSpecialtyStatus,
  reorderSpecialties,
  validateSpecialtyDeletion,
  deleteSpecialty,
} from '../../../services/specialtiesService';
import { toCatalogSlug } from '../../../utils/catalogUtils';

export function SpecialtiesTab({ showToast, setConfirmModal, canDelete = true }) {
  const {
    categories,
    activeCategories,
    specialties,
    loading,
    error,
    sourceMode,
    adapter,
    refreshCatalog,
    getCategoryById,
    applySavedSpecialty,
    applySpecialtyStatusToggle,
    applySpecialtyReassignment,
    applyDeletedSpecialty,
  } = useCatalog();

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSpecialty, setEditingSpecialty] = useState(null);
  const [saving, setSaving] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [formError, setFormError] = useState('');

  const [formName, setFormName] = useState('');
  const [formShortLabel, setFormShortLabel] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formIcon, setFormIcon] = useState('ri-book-open-line');
  const [formKeywords, setFormKeywords] = useState('');
  const [formOrder, setFormOrder] = useState(1);
  const [formActive, setFormActive] = useState(true);

  const filteredSpecialties = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return specialties.filter((spec) => {
      const matchesCat = categoryFilter === 'ALL' || spec.categoryId === categoryFilter;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        (spec.name || '').toLowerCase().includes(q) ||
        (spec.shortLabel || '').toLowerCase().includes(q) ||
        (spec.id || '').toLowerCase().includes(q)
      );
    });
  }, [specialties, categoryFilter, searchTerm]);

  const openModal = (spec = null) => {
    setFormError('');
    setEditingSpecialty(spec);
    if (spec) {
      setFormName(spec.name || '');
      setFormShortLabel(spec.shortLabel || '');
      setFormSlug(spec.slug || spec.id);
      setFormCategoryId(spec.categoryId || '');
      setFormIcon(spec.icon || 'ri-book-open-line');
      setFormKeywords(Array.isArray(spec.keywords) ? spec.keywords.join(', ') : '');
      setFormOrder(spec.order || 1);
      setFormActive(spec.active !== false);
    } else {
      setFormName('');
      setFormShortLabel('');
      setFormSlug('');
      setFormCategoryId(activeCategories[0]?.id || '');
      setFormIcon('ri-book-open-line');
      setFormKeywords('');
      setFormOrder(specialties.length + 1);
      setFormActive(true);
    }
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingSpecialty(null);
    setFormError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    const selectedCat = getCategoryById(formCategoryId);
    const isKeepingInactiveCurrent =
      editingSpecialty &&
      editingSpecialty.categoryId === formCategoryId &&
      selectedCat &&
      !selectedCat.active;

    if (!selectedCat || (!selectedCat.active && !isKeepingInactiveCurrent)) {
      setFormError('Debes seleccionar una categoría activa válida.');
      return;
    }

    const keywordsArray = formKeywords
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      if (editingSpecialty) {
        const updated = await updateSpecialty(editingSpecialty.id, {
          name: formName,
          shortLabel: formShortLabel || formName,
          categoryId: formCategoryId,
          icon: formIcon,
          keywords: keywordsArray,
          order: Number(formOrder),
          active: formActive,
          provisional: Boolean(editingSpecialty.provisional),
        }, adapter);
        applySavedSpecialty(updated, editingSpecialty);
        showToast?.(`Especialidad "${formName.trim()}" actualizada correctamente`);
      } else {
        const finalSlug = formSlug.trim() || toCatalogSlug(formName);
        const created = await createSpecialty({
          name: formName,
          shortLabel: formShortLabel || formName,
          slug: finalSlug,
          categoryId: formCategoryId,
          icon: formIcon,
          keywords: keywordsArray,
          order: Number(formOrder),
          active: formActive,
          provisional: false,
        }, adapter);
        applySavedSpecialty(created);
        showToast?.(`Especialidad "${formName.trim()}" creada correctamente`);
      }
      closeModal();
    } catch (err) {
      const msg = err?.message || 'Error al guardar la especialidad.';
      setFormError(msg);
      showToast?.(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReassignCategory = async (spec, newCategoryId) => {
    if (mutating || !newCategoryId || newCategoryId === spec.categoryId) return;
    const targetCat = getCategoryById(newCategoryId);
    if (!targetCat || !targetCat.active) {
      showToast?.('Solo puedes reasignar hacia una categoría activa.', 'error');
      return;
    }

    setMutating(true);
    try {
      const reassignedSpecialty = await reassignSpecialtyCategory(spec.id, newCategoryId, adapter);
      const confirmedCategoryId = reassignedSpecialty?.categoryId || newCategoryId;
      applySpecialtyReassignment(spec.id, confirmedCategoryId);
      showToast?.(`"${spec.name}" reasignada a "${targetCat.name}"`);
    } catch (err) {
      showToast?.(err?.message || 'Error al reasignar categoría', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleToggleStatus = async (spec) => {
    if (mutating) return;
    setMutating(true);
    try {
      const next = !spec.active;
      const confirmedStatus = await toggleSpecialtyStatus(spec.id, next, adapter);
      applySpecialtyStatusToggle(spec.id, confirmedStatus);
      showToast?.(`Especialidad "${spec.name}" ${next ? 'activada' : 'desactivada'}`);
    } catch (err) {
      showToast?.(err?.message || 'Error al cambiar el estado', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleMove = async (specId, direction) => {
    if (mutating) return;
    const idx = specialties.findIndex((s) => s.id === specId);
    const targetIdx = idx + direction;
    if (idx === -1 || targetIdx < 0 || targetIdx >= specialties.length) return;

    const reordered = [...specialties];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    setMutating(true);
    try {
      await reorderSpecialties(reordered.map((s) => s.id), adapter);
      await refreshCatalog();
      showToast?.('Orden de especialidades actualizado');
    } catch (err) {
      showToast?.(err?.message || 'Error al reordenar especialidades', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteClick = async (spec) => {
    if (mutating) return;
    setMutating(true);
    try {
      const check = await validateSpecialtyDeletion(spec.id, adapter);
      if (!check.canDelete) {
        showToast?.(check.reason || 'No se puede eliminar esta especialidad.', 'error');
        return;
      }

      setConfirmModal?.({
        open: true,
        title: '¿Eliminar Especialidad?',
        message: `¿Estás seguro de eliminar la especialidad "${spec.name}" (${spec.id})?`,
        actionText: 'Eliminar Especialidad',
        onConfirm: async () => {
          setMutating(true);
          try {
            await deleteSpecialty(spec.id, adapter);
            applyDeletedSpecialty(spec.id);
            showToast?.(`Especialidad "${spec.name}" eliminada`);
          } catch (err) {
            showToast?.(err?.message || 'No se pudo eliminar la especialidad', 'error');
          } finally {
            setMutating(false);
          }
        },
      });
    } catch (err) {
      showToast?.(err?.message || 'Error al validar dependencias de la especialidad', 'error');
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 shadow-xl space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-xl font-extrabold text-gray-900 dark:text-white">
              Especialidades del Catálogo
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
              Fuente: {sourceMode === 'local' ? 'Catálogo Local' : sourceMode}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Administra especialidades, reasigna su categoría (solo categorías activas) y gestiona su orden y visibilidad.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openModal()}
          disabled={activeCategories.length === 0}
          className="px-6 py-2.5 rounded-full bg-cecati hover:bg-cecati-hover disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm shadow-xl shadow-red-900/30 hover:shadow-red-900/50 hover:-translate-y-0.5 transition-all duration-300 flex items-center gap-2 cursor-pointer shrink-0"
        >
          <i className="ri-add-line text-lg"></i>
          <span>Nueva Especialidad</span>
        </button>
      </div>

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row items-center gap-3 w-full bg-gray-50 dark:bg-gray-900/40 p-3 rounded-2xl border border-gray-100/80 dark:border-gray-700/50">
        <div className="relative flex-1 w-full">
          <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm"></i>
          <input
            type="text"
            placeholder="Buscar especialidad por nombre o slug..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-cecati text-gray-700 dark:text-gray-200"
          />
        </div>
        <div className="w-full sm:w-64">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-cecati text-gray-700 dark:text-gray-200 cursor-pointer"
          >
            <option value="ALL">Todas las categorías</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name} {!cat.active ? '(Inactiva)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-bold text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 space-y-3">
          <i className="ri-loader-4-line ri-spin text-3xl text-cecati block"></i>
          <p className="text-sm text-gray-500">Cargando especialidades...</p>
        </div>
      ) : filteredSpecialties.length === 0 ? (
        <div className="text-center py-12 space-y-3 text-gray-500 dark:text-gray-400">
          <i className="ri-bookmark-line text-4xl block"></i>
          <p className="text-sm font-medium">No hay especialidades que coincidan con el filtro.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">
                <th className="py-3 px-2">Orden</th>
                <th className="py-3 px-2">Especialidad</th>
                <th className="py-3 px-2">Categoría Asignada</th>
                <th className="py-3 px-2">Estado</th>
                <th className="py-3 px-2 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60 text-gray-700 dark:text-gray-300">
              {filteredSpecialties.map((spec) => {
                const parentCat = getCategoryById(spec.categoryId);
                const globalIdx = specialties.findIndex((s) => s.id === spec.id);
                return (
                  <tr key={spec.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/40 transition-colors">
                    <td className="py-3 px-2">
                      <div className="flex items-center gap-1">
                        <span className="w-6 text-center font-mono font-bold text-gray-500 dark:text-gray-400">
                          {spec.order}
                        </span>
                        <button
                          type="button"
                          disabled={mutating || globalIdx <= 0}
                          onClick={() => handleMove(spec.id, -1)}
                          title="Subir orden"
                          className="p-1 rounded-md bg-gray-100 dark:bg-gray-700 hover:bg-cecati hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                        >
                          <i className="ri-arrow-up-s-line"></i>
                        </button>
                        <button
                          type="button"
                          disabled={mutating || globalIdx === -1 || globalIdx >= specialties.length - 1}
                          onClick={() => handleMove(spec.id, 1)}
                          title="Bajar orden"
                          className="p-1 rounded-md bg-gray-100 dark:bg-gray-700 hover:bg-cecati hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                        >
                          <i className="ri-arrow-down-s-line"></i>
                        </button>
                      </div>
                    </td>

                    <td className="py-3 px-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-gray-700 text-cecati dark:text-red-400 flex items-center justify-center text-base shrink-0">
                          <i className={spec.icon || 'ri-book-open-line'}></i>
                        </span>
                        <div>
                          <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                            <span>{spec.name}</span>
                            {spec.provisional && (
                              <span
                                className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-300/60 dark:border-amber-700/60"
                                title="Clasificación provisional pendiente de confirmación del plantel"
                              >
                                Provisional
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400 font-mono">
                            {spec.slug || spec.id} • Corta: {spec.shortLabel || spec.name}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-2">
                      <div className="space-y-1">
                        <select
                          disabled={mutating}
                          value={spec.categoryId}
                          onChange={(e) => handleReassignCategory(spec, e.target.value)}
                          className="px-2.5 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-cecati cursor-pointer disabled:opacity-50"
                        >
                          {parentCat && !parentCat.active && (
                            <option value={parentCat.id} disabled>
                              {parentCat.name} (Inactiva)
                            </option>
                          )}
                          {activeCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                        {parentCat && !parentCat.active && (
                          <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                            Categoría padre desactivada
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-2">
                      <button
                        type="button"
                        disabled={mutating}
                        onClick={() => handleToggleStatus(spec)}
                        className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                          spec.active
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-300'
                            : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                        }`}
                      >
                        {spec.active ? 'Activa' : 'Inactiva'}
                      </button>
                    </td>

                    <td className="py-3 px-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={() => openModal(spec)}
                          className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition-colors font-bold text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <i className="ri-edit-line"></i> Editar
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={mutating}
                            onClick={() => handleDeleteClick(spec)}
                            className="p-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white transition-colors font-bold text-xs flex items-center gap-1 cursor-pointer"
                          >
                            <i className="ri-delete-bin-line"></i> Eliminar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal de Especialidad */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          onClick={closeModal}
        >
          <div
            className="relative w-full max-w-xl bg-white dark:bg-gray-800 rounded-3xl overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80">
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                  <i className={editingSpecialty ? 'ri-edit-line text-cecati' : 'ri-add-circle-line text-cecati'}></i>
                  <span>{editingSpecialty ? 'Editar Especialidad' : 'Nueva Especialidad'}</span>
                </h3>
                {editingSpecialty?.provisional && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300">
                    Provisional
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 hover:bg-red-600 hover:text-white text-gray-700 dark:text-gray-300 transition-colors flex items-center justify-center cursor-pointer"
              >
                <i className="ri-close-line"></i>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs sm:text-sm max-h-[80vh] overflow-y-auto custom-scrollbar">
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs font-bold text-red-600 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">Nombre *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      if (!editingSpecialty) {
                        setFormSlug(toCatalogSlug(e.target.value));
                      }
                    }}
                    placeholder="Ej. Asistente Educativo"
                    className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">Etiqueta Corta</label>
                  <input
                    type="text"
                    maxLength={50}
                    value={formShortLabel}
                    onChange={(e) => setFormShortLabel(e.target.value)}
                    placeholder="Ej. Asistente Educativo"
                    className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">
                    ID / Slug {editingSpecialty ? '(Inmutable)' : '*'}
                  </label>
                  <input
                    type="text"
                    value={editingSpecialty ? editingSpecialty.slug || editingSpecialty.id : formSlug}
                    onChange={(e) => !editingSpecialty && setFormSlug(toCatalogSlug(e.target.value))}
                    disabled={Boolean(editingSpecialty)}
                    placeholder="asistente-educativo"
                    className="w-full px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600 font-mono text-xs text-gray-700 dark:text-gray-300 disabled:opacity-70 disabled:cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">Categoría Asignada *</label>
                  <select
                    required
                    value={formCategoryId}
                    onChange={(e) => setFormCategoryId(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white cursor-pointer"
                  >
                    {editingSpecialty && (() => {
                      const curr = getCategoryById(editingSpecialty.categoryId);
                      return curr && !curr.active ? (
                        <option value={curr.id} disabled>
                          {curr.name} (Inactiva)
                        </option>
                      ) : null;
                    })()}
                    {activeCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">Orden *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={formOrder}
                    onChange={(e) => setFormOrder(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-gray-900 dark:text-white block">Icono (RemixIcon)</label>
                  <div className="flex items-center gap-2">
                    <span className="w-10 h-10 rounded-xl bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-lg text-cecati shrink-0">
                      <i className={formIcon || 'ri-book-open-line'}></i>
                    </span>
                    <input
                      type="text"
                      value={formIcon}
                      onChange={(e) => setFormIcon(e.target.value)}
                      placeholder="ri-book-open-line"
                      className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white block">
                  Palabras clave de búsqueda (separadas por coma)
                </label>
                <input
                  type="text"
                  value={formKeywords}
                  onChange={(e) => setFormKeywords(e.target.value)}
                  placeholder="asistente educativo, cuidado infantil, preescolar"
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                />
              </div>

              <label className="flex items-center gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={(e) => setFormActive(e.target.checked)}
                  className="w-4 h-4 accent-cecati rounded cursor-pointer"
                />
                <span className="font-bold text-gray-700 dark:text-gray-200">
                  Especialidad activa (visible en catálogo y seleccionable para cursos)
                </span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-5 py-2.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-full bg-cecati hover:bg-cecati-hover disabled:opacity-60 text-white font-extrabold text-xs shadow-lg cursor-pointer flex items-center gap-1.5"
                >
                  {saving && <i className="ri-loader-4-line ri-spin"></i>}
                  <span>{editingSpecialty ? 'Guardar Cambios' : 'Crear Especialidad'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
