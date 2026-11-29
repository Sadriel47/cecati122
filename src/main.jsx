import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './assets/css/styles.css';
import './index.css';
import { resolveAppEnv } from './config/appEnvResolver.js';
import PreviewNotice from './components/common/PreviewNotice.jsx';

const root = createRoot(document.getElementById('root'));

function renderConfigError(message) {
  root.render(
    <div className="min-h-screen flex items-center justify-center bg-gray-950 text-white p-6">
      <div className="max-w-lg w-full rounded-2xl border border-red-500/40 bg-red-950/30 p-6 space-y-3">
        <h1 className="text-xl font-black text-red-400">
          Error de configuración de entorno
        </h1>
        <p className="text-sm text-gray-200 leading-relaxed">
          {message || 'No fue posible inicializar el entorno de forma segura.'}
        </p>
      </div>
    </div>
  );
}

async function bootstrap() {
  let appEnv;
  try {
    appEnv = resolveAppEnv(import.meta.env);
  } catch {
    root.render(
      <StrictMode>
        <PreviewNotice isConfigError />
      </StrictMode>
    );
    return;
  }

  if (appEnv === 'preview') {
    root.render(
      <StrictMode>
        <PreviewNotice />
      </StrictMode>
    );
    return;
  }

  try {
    const [{ env }, { assertEmulatorsReady }, { default: App }] = await Promise.all([
      import('./config/env.js'),
      import('./firebase/config.js'),
      import('./App.jsx'),
    ]);

    if (env.useEmulators) {
      try {
        await assertEmulatorsReady();
      } catch (err) {
        root.render(
          <div className="min-h-screen flex items-center justify-center bg-gray-950 text-white p-6">
            <div className="max-w-lg w-full rounded-2xl border border-red-500/40 bg-red-950/30 p-6 space-y-3">
              <h1 className="text-xl font-black text-red-400">
                Firebase Emulator Suite no disponible
              </h1>
              <p className="text-sm text-gray-200 leading-relaxed">
                {err?.message || 'No se pudo conectar a los emuladores locales.'}
              </p>
              <p className="text-xs text-gray-400 font-mono">
                Ejecuta: npm run emulators
              </p>
            </div>
          </div>
        );
        return;
      }
    }

    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  } catch (err) {
    renderConfigError(err?.message);
  }
}

bootstrap();
