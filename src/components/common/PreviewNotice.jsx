/**
 * Pantalla informativa aislada para despliegues Preview sin Firebase Staging.
 * No importa Firebase, Router, AuthContext, SiteConfigContext ni CatalogContext.
 * No expone variables de entorno, claves ni identificadores internos.
 */
export default function PreviewNotice({ isConfigError = false }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 text-gray-900 px-4 py-12">
      <section
        aria-labelledby="preview-notice-title"
        className="w-full max-w-lg rounded-3xl bg-white border border-gray-200 shadow-xl p-7 sm:p-9 space-y-5 text-center"
      >
        <div className="mx-auto w-14 h-14 rounded-2xl bg-red-800 text-white flex items-center justify-center shadow-md">
          <span className="text-xl font-black tracking-tight">122</span>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-widest text-red-800">
            CECATI 122 — Entorno de Vista Previa
          </p>
          <h1
            id="preview-notice-title"
            className="text-2xl sm:text-3xl font-black text-gray-900 leading-tight"
          >
            {isConfigError
              ? 'Entorno de vista previa bloqueado'
              : 'Vista previa pendiente de configuración'}
          </h1>
        </div>

        <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
          {isConfigError
            ? 'La configuración de este entorno de pruebas no es válida, por lo que la aplicación se ha detenido de forma segura sin conectarse a servicios productivos.'
            : 'Este entorno de pruebas todavía no tiene habilitado Firebase Staging, por lo que los servicios de datos, catálogo y administración permanecen desactivados.'}
        </p>

        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 font-medium leading-relaxed">
          Por seguridad, las compilaciones de vista previa nunca se conectan al entorno oficial de producción.
        </div>
      </section>
    </main>
  );
}
