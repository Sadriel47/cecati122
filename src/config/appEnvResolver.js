/**
 * Selector puro de entorno de ejecución.
 * No inicializa Firebase ni ejecuta validaciones con efectos secundarios.
 * Entornos soportados: 'development' | 'ci' | 'preview' | 'production'.
 */

export const OFFICIAL_PROD_PROJECT_ID = 'cecati122-c7cfb';
export const ALLOWED_APP_ENVS = ['development', 'ci', 'preview', 'production'];

/**
 * Resuelve de forma explícita y determinista el entorno de ejecución.
 * La detección de Cloudflare Pages (CF_PAGES / CF_PAGES_BRANCH) tiene precedencia
 * para impedir que una rama Preview se comporte como Production manipulando VITE_*.
 *
 * @param {Object} sourceEnv
 * @returns {'development'|'ci'|'preview'|'production'}
 */
export function resolveAppEnv(sourceEnv = {}) {
  const explicitEnv = sourceEnv?.VITE_APP_ENV ? String(sourceEnv.VITE_APP_ENV).trim().toLowerCase() : '';
  const isDevFlag = Boolean(sourceEnv?.DEV);
  const isCiFlag = sourceEnv?.VITE_CI === 'true' || sourceEnv?.CI === 'true';
  const isCfPages = sourceEnv?.VITE_CF_PAGES === '1' || sourceEnv?.CF_PAGES === '1';
  const cfBranch = String(sourceEnv?.VITE_CF_PAGES_BRANCH || sourceEnv?.CF_PAGES_BRANCH || '').trim();

  if (explicitEnv && !ALLOWED_APP_ENVS.includes(explicitEnv)) {
    throw new Error(
      `❌ Error de Configuración: VITE_APP_ENV="${explicitEnv}" no es válido. Valores permitidos: ${ALLOWED_APP_ENVS.join(', ')}.`
    );
  }

  // Protección fail-closed para builds de Cloudflare Pages: exige rama explícita
  if (isCfPages) {
    if (!cfBranch) {
      throw new Error(
        '❌ Error de Aislamiento (Cloudflare Pages): CF_PAGES=1 requiere que CF_PAGES_BRANCH esté presente y no vacío.'
      );
    }
    if (cfBranch !== 'main') {
      if (explicitEnv === 'production') {
        throw new Error(
          `❌ Error de Aislamiento: Cloudflare Pages está compilando la rama "${cfBranch}" (Preview) pero VITE_APP_ENV="production".`
        );
      }
      return 'preview';
    }
    if (explicitEnv === 'preview') {
      throw new Error(
        '❌ Error de Aislamiento: Contradicción entre rama "main" de Cloudflare Pages y VITE_APP_ENV="preview".'
      );
    }
    if (explicitEnv && explicitEnv !== 'production') {
      throw new Error(
        `❌ Error de Aislamiento: Contradicción entre rama "main" de Cloudflare Pages y VITE_APP_ENV="${explicitEnv}".`
      );
    }
    return 'production';
  }

  if (explicitEnv) {
    if (isDevFlag && (explicitEnv === 'production' || explicitEnv === 'preview')) {
      throw new Error(
        `❌ Error de Aislamiento: En desarrollo local (DEV=true) está prohibido seleccionar VITE_APP_ENV="${explicitEnv}".`
      );
    }
    return explicitEnv;
  }

  if (isCiFlag) return 'ci';
  if (isDevFlag) return 'development';
  return 'production';
}
