export function RouteFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-screen flex items-center justify-center px-4 pt-28 pb-16 bg-gray-50 dark:bg-gray-900 transition-colors"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <i className="ri-loader-4-line ri-spin text-4xl text-cecati" aria-hidden="true"></i>
        <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
          Cargando sección...
        </p>
      </div>
    </div>
  );
}
