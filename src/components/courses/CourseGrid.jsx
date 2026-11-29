import { CourseCard } from './CourseCard';
import { CourseCardSkeleton } from './CourseCardSkeleton';

export function CourseGrid({
  filteredCourses,
  totalLoadedCourses = 0,
  loading,
  loadingMore = false,
  hasMore = false,
  onLoadMore,
  error = null,
  onRetry,
  onOpenDetails,
  onResetFilters
}) {
  return (
    <section className="max-w-6xl mx-auto px-4 py-12 transition-colors duration-300">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-200 dark:border-gray-700 pb-4">
          <div>
            <h2 className="text-2xl font-black text-gray-900 dark:text-white tracking-tight">
              Cursos Disponibles
            </h2>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
              Selecciona un programa para ver el temario, requisitos e inscribirte.
            </p>
          </div>
          <span className="text-xs font-bold text-cecati dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-1 rounded-full self-start sm:self-auto">
            {filteredCourses.length} {filteredCourses.length === 1 ? 'curso disponible' : 'cursos disponibles'}
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
            {Array.from({ length: 6 }).map((_, idx) => (
              <CourseCardSkeleton key={idx} />
            ))}
          </div>
        ) : error && totalLoadedCourses === 0 ? (
          <div className="text-center py-16 space-y-3 text-red-700 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 rounded-3xl p-8 border border-red-200 dark:border-red-900/50 shadow-sm">
            <i className="ri-error-warning-line text-4xl block"></i>
            <p className="text-sm font-bold">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-5 py-2.5 rounded-full bg-cecati text-white text-xs font-bold hover:bg-cecati-hover transition-colors cursor-pointer"
              >
                Reintentar
              </button>
            )}
          </div>
        ) : totalLoadedCourses === 0 ? (
          <div className="text-center py-16 space-y-3 text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-800 rounded-3xl p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
            <i className="ri-book-open-line text-4xl block"></i>
            <p className="text-sm font-medium">Aún no hay cursos activos disponibles en el catálogo.</p>
          </div>
        ) : filteredCourses.length === 0 ? (
          <div className="text-center py-16 space-y-3 text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-800 rounded-3xl p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
            <i className="ri-search-eye-line text-4xl block"></i>
            <p className="text-sm font-medium">No se encontraron cursos que coincidan con la búsqueda o categoría.</p>
            <button
              type="button"
              onClick={onResetFilters}
              className="px-5 py-2.5 rounded-full bg-cecati text-white text-xs font-bold hover:bg-cecati-hover transition-colors cursor-pointer"
            >
              Limpiar búsqueda y ver todos
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
              {filteredCourses.map((course) => (
                <CourseCard
                  key={course.id}
                  course={course}
                  onOpenDetails={onOpenDetails}
                />
              ))}
            </div>

            {hasMore && (
              <div className="pt-4 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="px-6 py-3 rounded-full bg-cecati text-white text-xs sm:text-sm font-bold hover:bg-cecati-hover transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-2 shadow-md"
                >
                  {loadingMore ? (
                    <>
                      <i className="ri-loader-4-line ri-spin"></i>
                      <span>Cargando más cursos...</span>
                    </>
                  ) : (
                    <>
                      <span>Cargar más cursos</span>
                      <i className="ri-arrow-down-line"></i>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
