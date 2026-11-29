import { useState, useMemo } from 'react';
import { useCatalog } from '../../../context/CatalogContext';
import {
  createCategory,
  updateCategory,
  toggleCategoryStatus,
  reorderCategories,
  validateCategoryDeletion,
  deleteCategory,
} from '../../../services/categoriesService';
import { toCatalogSlug } from '../../../utils/catalogUtils';

const ICON_PRESETS = [
  'ri-heart-pulse-line',
  'ri-tools-line',
  'ri-computer-line',
  'ri-briefcase-line',
  'ri-scissors-line',
  'ri-shirt-line',
  'ri-cake-3-line',
  'ri-global-line',
  'ri-folder-line',
];

export function CategoriesTab({ showToast, setConfirmModal, canDelete = true }) {
  const {
    categories,
    specialties,
    loading,
    error,
    sourceMode,
    adapter,
    refreshCatalog,
    applySavedCategory,
    applyCategoryStatusToggle,
    applyDeletedCategory,
  } = useCatalog();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [saving, setSaving] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [formError, setFormError] = useState('');

  const [formName, setFormName] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [formIcon, setFormIcon] = useState('ri-folder-line');
  const [formOrder, setFormOrder] = useState(1);
  const [formActive, setFormActive] = useState(true);

  const specialtyCounts = useMemo(() => {
    const counts = {};
    specialties.forEach((s) => {
      if (s.categoryId) {
        counts[s.categoryId] = (counts[s.categoryId] || 0) + 1;
      }
    });
    return counts;
  }, [specialties]);

  const openModal = (category = null) => {
    setFormError('');
    setEditingCategory(category);
    if (category) {
      setFormName(category.name || '');
      setFormSlug(category.slug || category.id);
      setFormIcon(category.icon || 'ri-folder-line');
      setFormOrder(category.order || 1);
      setFormActive(category.active !== false);
    } else {
      setFormName('');
      setFormSlug('');
      setFormIcon('ri-folder-line');
      setFormOrder(categories.length + 1);
      setFormActive(true);
    }
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingCategory(null);
    setFormError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editingCategory) {
        const updated = await updateCategory(editingCategory.id, {
          name: formName,
          icon: formIcon,
          order: Number(formOrder),
          active: formActive,
        }, adapter);
        applySavedCategory(updated, editingCategory);
        showToast?.(`Categoría "${formName.trim()}" actualizada correctamente`);
      } else {
        const finalSlug = formSlug.trim() || toCatalogSlug(formName);
        const created = await createCategory({
          name: formName,
          slug: finalSlug,
          icon: formIcon,
          order: Number(formOrder),
          active: formActive,
        }, adapter);
        applySavedCategory(created);
        showToast?.(`Categoría "${formName.trim()}" creada correctamente`);
      }
      closeModal();
    } catch (err) {
      const msg = err?.message || 'Error al guardar la categoría.';
      setFormError(msg);
      showToast?.(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (category) => {
    if (mutating) return;
    setMutating(true);
    try {
      const next = !category.active;
      const confirmedStatus = await toggleCategoryStatus(category.id, next, adapter);
      applyCategoryStatusToggle(category.id, confirmedStatus);
      showToast?.(`Categoría "${category.name}" ${next ? 'activada' : 'desactivada'}`);
    } catch (err) {
      showToast?.(err?.message || 'Error al cambiar el estado de la categoría', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleMove = async (index, direction) => {
    if (mutating) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= categories.length) return;

    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    setMutating(true);
    try {
      await reorderCategories(reordered.map((c) => c.id), adapter);
      await refreshCatalog();
      showToast?.('Orden de categorías actualizado');
    } catch (err) {
      showToast?.(err?.message || 'Error al reordenar categorías', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteClick = async (category) => {
    if (mutating) return;
    setMutating(true);
    try {
      const check = await validateCategoryDeletion(category.id, adapter);
      if (!check.canDelete) {
        showToast?.(check.reason || 'No se puede eliminar esta categoría.', 'error');
        return;
      }

      setConfirmModal?.({
        open: true,
        title: '¿Eliminar Categoría?',
        message: `¿Estás seguro de eliminar la categoría "${category.name}" (${category.id})? Esta acción no se puede deshacer.`,
        actionText: 'Eliminar Categoría',
        onConfirm: async () => {
          setMutating(true);
          try {
            await deleteCategory(category.id, adapter);
            applyDeletedCategory(category.id);
            showToast?.(`Categoría "${category.name}" eliminada`);
          } catch (err) {
            showToast?.(err?.message || 'No se pudo eliminar la categoría', 'error');
          } finally {
            setMutating(false);
          }
        },
      });
    } catch (err) {
      showToast?.(err?.message || 'Error al validar dependencias de la categoría', 'error');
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
              Categorías del Catálogo
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
              Fuente: {sourceMode === 'local' ? 'Catálogo Local' : sourceMode}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Crea, edita, ordena y activa/desactiva las categorías principales. Los identificadores y slugs son inmutables tras crearse.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openModal()}
          className="px-6 py-2.5 rounded-full bg-cecati hover:bg-cecati-hover text-white font-extrabold text-xs sm:text-sm shadow-xl shadow-red-900/30 hover:shadow-red-900/50 hover:-translate-y-0.5 transition-all duration-300 flex items-center gap-2 cursor-pointer shrink-0"
        >
          <i className="ri-add-line text-lg"></i>
          <span>Nueva Categoría</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-bold text-red-600 dark:text-red-300 flex items-center gap-2">
          <i className="ri-error-warning-line text-base"></i>
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 space-y-3">
          <i className="ri-loader-4-line ri-spin text-3xl text-cecati block"></i>
          <p className="text-sm text-gray-500">Cargando categorías...</p>
        </div>
      ) : categories.length === 0 ? (
        <div className="text-center py-12 space-y-3 text-gray-500 dark:text-gray-400">
          <i className="ri-folder-line text-4xl block"></i>
          <p className="text-sm font-medium">No hay categorías registradas.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">
                <th className="py-3 px-2">Orden</th>
                <th className="py-3 px-2">Categoría</th>
                <th className="py-3 px-2">ID / Slug (Inmutable)</th>
                <th className="py-3 px-2 text-center">Especialidades</th>
                <th className="py-3 px-2">Estado</th>
                <th className="py-3 px-2 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60 text-gray-700 dark:text-gray-300">
              {categories.map((cat, idx) => {
                const count = specialtyCounts[cat.id] || 0;
                return (
                  <tr key={cat.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/40 transition-colors">
                    <td className="py-3 px-2">
                      <div className="flex items-center gap-1">
                        <span className="w-6 text-center font-mono font-bold text-gray-500 dark:text-gray-400">
                          {cat.order}
                        </span>
                        <button
                          type="button"
                          disabled={mutating || idx === 0}
                          onClick={() => handleMove(idx, -1)}
                          title="Subir orden"
                          className="p-1 rounded-md bg-gray-100 dark:bg-gray-700 hover:bg-cecati hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                        >
                          <i className="ri-arrow-up-s-line"></i>
                        </button>
                        <button
                          type="button"
                          disabled={mutating || idx === categories.length - 1}
                          onClick={() => handleMove(idx, 1)}
                          title="Bajar orden"
                          className="p-1 rounded-md bg-gray-100 dark:bg-gray-700 hover:bg-cecati hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                        >
                          <i className="ri-arrow-down-s-line"></i>
                        </button>
                      </div>
                    </td>

                    <td className="py-3 px-2 font-bold text-gray-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-950/60 text-cecati dark:text-red-400 flex items-center justify-center text-base shrink-0">
                          <i className={cat.icon || 'ri-folder-line'}></i>
                        </span>
                        <span>{cat.name}</span>
                      </div>
                    </td>

                    <td className="py-3 px-2">
                      <code className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-700 text-[11px] font-mono text-gray-600 dark:text-gray-300">
                        {cat.slug || cat.id}
                      </code>
                    </td>

                    <td className="py-3 px-2 text-center">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                        {count}
                      </span>
                    </td>

                    <td className="py-3 px-2">
                      <button
                        type="button"
                        disabled={mutating}
                        onClick={() => handleToggleStatus(cat)}
                        className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                          cat.active
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-300'
                            : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                        }`}
                      >
                        {cat.active ? 'Activa' : 'Inactiva'}
                      </button>
                    </td>

                    <td className="py-3 px-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={() => openModal(cat)}
                          className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition-colors font-bold text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <i className="ri-edit-line"></i> Editar
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={mutating}
                            onClick={() => handleDeleteClick(cat)}
                            title={count > 0 ? 'Tiene especialidades asociadas' : 'Eliminar categoría'}
                            className={`p-2 rounded-lg transition-colors font-bold text-xs flex items-center gap-1 cursor-pointer ${
                              count > 0
                                ? 'bg-gray-100 dark:bg-gray-700 text-gray-400 dark:text-gray-500 hover:bg-gray-200'
                                : 'bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white'
                            }`}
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

      {/* Modal de Categoría */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          onClick={closeModal}
        >
          <div
            className="relative w-full max-w-lg bg-white dark:bg-gray-800 rounded-3xl overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80">
              <h3 className="text-lg font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                <i className={editingCategory ? 'ri-edit-line text-cecati' : 'ri-add-circle-line text-cecati'}></i>
                <span>{editingCategory ? `Editar Categoría` : 'Nueva Categoría'}</span>
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 hover:bg-red-600 hover:text-white text-gray-700 dark:text-gray-300 transition-colors flex items-center justify-center cursor-pointer"
              >
                <i className="ri-close-line"></i>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs sm:text-sm">
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs font-bold text-red-600 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white block">Nombre de la Categoría *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={formName}
                  onChange={(e) => {
                    setFormName(e.target.value);
                    if (!editingCategory) {
                      setFormSlug(toCatalogSlug(e.target.value));
                    }
                  }}
                  placeholder="Ej. Salud y Educación"
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-gray-900 dark:text-white block">
                  Identificador / Slug {editingCategory ? '(Inmutable)' : '*'}
                </label>
                <input
                  type="text"
                  value={editingCategory ? editingCategory.slug || editingCategory.id : formSlug}
                  onChange={(e) => !editingCategory && setFormSlug(toCatalogSlug(e.target.value))}
                  disabled={Boolean(editingCategory)}
                  placeholder="salud-y-educacion"
                  className="w-full px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600 font-mono text-xs text-gray-700 dark:text-gray-300 disabled:opacity-70 disabled:cursor-not-allowed"
                />
                {editingCategory && (
                  <p className="text-[11px] text-gray-400">
                    ID de documento: <span className="font-mono">{editingCategory.id}</span> (no editable tras su creación).
                  </p>
                )}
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
                      <i className={formIcon || 'ri-folder-line'}></i>
                    </span>
                    <input
                      type="text"
                      value={formIcon}
                      onChange={(e) => setFormIcon(e.target.value)}
                      placeholder="ri-folder-line"
                      className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-cecati text-gray-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ICON_PRESETS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setFormIcon(ic)}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center border cursor-pointer transition-colors ${
                      formIcon === ic
                        ? 'bg-cecati text-white border-cecati'
                        : 'bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:border-cecati'
                    }`}
                    title={ic}
                  >
                    <i className={ic}></i>
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={(e) => setFormActive(e.target.checked)}
                  className="w-4 h-4 accent-cecati rounded cursor-pointer"
                />
                <span className="font-bold text-gray-700 dark:text-gray-200">
                  Categoría activa (visible para asignar especialidades y mostrar en catálogo)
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
                  <span>{editingCategory ? 'Guardar Cambios' : 'Crear Categoría'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
