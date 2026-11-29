export function StatsRibbon({ totalCount = null }) {
  const hasRealCount = typeof totalCount === 'number' && Number.isFinite(totalCount) && totalCount > 0;
  return (
    <section className="py-10 sm:py-14 bg-zinc-900/90 dark:bg-zinc-950 border-y border-zinc-800/80 transition-colors">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 text-center divide-y sm:divide-y-0 sm:divide-x divide-zinc-800/60">
          <div className="pt-4 sm:pt-0 sm:px-4 space-y-1">
            <span className="block text-3xl sm:text-4xl font-black text-white tracking-tight">
              {hasRealCount ? totalCount : 'Catálogo'}
            </span>
            <span className="text-xs sm:text-sm font-semibold text-zinc-400">
              {hasRealCount ? 'Cursos Activos' : 'Oferta Vigente'}
            </span>
          </div>

          <div className="pt-4 sm:pt-0 sm:px-4 space-y-1">
            <span className="block text-3xl sm:text-4xl font-black text-white tracking-tight">
              SEP
            </span>
            <span className="text-xs sm:text-sm font-semibold text-zinc-400">
              Validez Oficial
            </span>
          </div>

          <div className="pt-4 sm:pt-0 sm:px-4 space-y-1">
            <span className="block text-3xl sm:text-4xl font-black text-white tracking-tight">
              DGCFT
            </span>
            <span className="text-xs sm:text-sm font-semibold text-zinc-400">
              Capacitación Técnica
            </span>
          </div>

          <div className="pt-4 sm:pt-0 sm:px-4 space-y-1">
            <span className="block text-3xl sm:text-4xl font-black text-white tracking-tight">
              Práctico
            </span>
            <span className="text-xs sm:text-sm font-semibold text-zinc-400">
              Talleres Equipados
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
