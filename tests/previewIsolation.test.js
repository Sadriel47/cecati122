import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAppEnv, OFFICIAL_PROD_PROJECT_ID } from '../src/config/appEnvResolver.js';
import { validateEnv } from '../src/config/env.js';
import { initFirebaseAppCheck } from '../src/firebase/appCheck.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('Preview Isolation: resolveAppEnv es puro, identifica ramas Preview y bloquea evasión VITE_APP_ENV=production', () => {
  assert.equal(resolveAppEnv({ CF_PAGES: '1', CF_PAGES_BRANCH: 'preview' }), 'preview');
  assert.equal(resolveAppEnv({ VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'feature/ui' }), 'preview');
  assert.equal(resolveAppEnv({ CF_PAGES: '1', CF_PAGES_BRANCH: 'main' }), 'production');

  // Combinación inválida bloqueada (no permite convertir Preview en Production)
  assert.throws(
    () => resolveAppEnv({ CF_PAGES: '1', CF_PAGES_BRANCH: 'preview', VITE_APP_ENV: 'production' }),
    /Preview.*VITE_APP_ENV="production"/
  );

  // validateEnv sigue fail-closed para Preview (no valida como Production)
  assert.throws(
    () => validateEnv({
      CF_PAGES: '1',
      CF_PAGES_BRANCH: 'preview',
      VITE_FIREBASE_API_KEY: 'synthetic',
      VITE_FIREBASE_AUTH_DOMAIN: 'cecati122-c7cfb.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: OFFICIAL_PROD_PROJECT_ID,
      VITE_FIREBASE_STORAGE_BUCKET: 'cecati122-c7cfb.appspot.com',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '207014945536',
      VITE_FIREBASE_APP_ID: '1:207014945536:web:synthetic',
    }),
    /Bloqueo de Aislamiento \(Preview\)/
  );
});

test('Preview Isolation: invariantes estáticos en appEnvResolver.js, main.jsx y PreviewNotice.jsx', () => {
  const resolverSrc = fs.readFileSync(path.join(ROOT, 'src/config/appEnvResolver.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.jsx'), 'utf8');
  const noticeSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/PreviewNotice.jsx'), 'utf8');

  // appEnvResolver.js no importa Firebase ni ejecuta validateEnv
  assert.equal(/import\s+.*firebase/i.test(resolverSrc), false);
  assert.equal(/validateEnv/.test(resolverSrc), false);

  // main.jsx NO importa estáticamente App.jsx, env.js ni firebase/config.js
  assert.equal(/^import\s+.*from\s+['"]\.\/App\.jsx['"]/m.test(mainSrc), false);
  assert.equal(/^import\s+.*from\s+['"]\.\/config\/env\.js['"]/m.test(mainSrc), false);
  assert.equal(/^import\s+.*from\s+['"]\.\/firebase\/config\.js['"]/m.test(mainSrc), false);

  // main.jsx retorna PreviewNotice antes de importar dinámicamente App.jsx y firebase/config.js
  const previewBlockIdx = mainSrc.indexOf("appEnv === 'preview'");
  const dynamicAppIdx = mainSrc.indexOf("import('./App.jsx')");
  const dynamicFirebaseIdx = mainSrc.indexOf("import('./firebase/config.js')");
  assert.ok(previewBlockIdx > 0 && dynamicAppIdx > previewBlockIdx && dynamicFirebaseIdx > previewBlockIdx);

  // Manejo de error en resolveAppEnv también retorna PreviewNotice sin continuar a App.jsx
  assert.match(mainSrc, /try\s*\{\s*appEnv\s*=\s*resolveAppEnv\(import\.meta\.env\);\s*\}\s*catch\s*\{[\s\S]*PreviewNotice[\s\S]*return;/);

  // PreviewNotice.jsx es completamente independiente y no importa ni expone IDs ni formularios/auth
  assert.equal(/\bimport\b.*(firebase|react-router|AuthContext|SiteConfigContext|CatalogContext)/i.test(noticeSrc), false);
  for (const forbidden of ['cecati122-c7cfb', 'VITE_', '<form', '<input']) {
    assert.equal(noticeSrc.includes(forbidden), false, `PreviewNotice no debe contener ${forbidden}`);
  }
});

test('Preview Isolation: App Check nunca se inicializa en preview ni en emuladores', () => {
  let calls = 0;
  const mockApp = { name: '[PREVIEW]' };
  const previewRes = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'preview', useEmulators: false, appCheckSiteKey: 'synthetic-key' },
    { initializeAppCheckFn: () => { calls += 1; return {}; } }
  );
  assert.equal(previewRes.initialized, false);
  assert.equal(previewRes.reason, 'disabled-in-emulators');
  assert.equal(calls, 0);
});
