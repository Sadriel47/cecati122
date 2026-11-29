import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { validateEmulatorEnv, EMULATOR_PROJECT_ID } from '../bootstrap/validateEmulatorEnv.mjs';

export const EMULATOR_DATA_DIR = path.resolve('.tmp', 'emulator-data');
export const EMULATOR_BACKUPS_DIR = path.resolve('.tmp', 'emulator-backups');

export const LOCAL_EMULATOR_PORTS = {
  auth: 9099,
  firestore: 8080,
  storage: 9199,
  hub: 4400,
  ui: 4000,
  vite: 5173,
};

export function validateLocalDevEnv(env = process.env) {
  if (env.CF_PAGES_BRANCH && String(env.CF_PAGES_BRANCH).trim() !== '') {
    throw new Error('❌ [FAIL-CLOSED] CF_PAGES_BRANCH detectada; ejecución local rechazada.');
  }
  if (env.VITE_CF_PAGES_BRANCH && String(env.VITE_CF_PAGES_BRANCH).trim() !== '') {
    throw new Error('❌ [FAIL-CLOSED] VITE_CF_PAGES_BRANCH detectada; ejecución local rechazada.');
  }

  const envLocalPath = path.resolve('.env.local');
  if (fs.existsSync(envLocalPath)) {
    const raw = fs.readFileSync(envLocalPath, 'utf8');
    if (/^\s*VITE_USE_EMULATORS\s*=\s*false\b/im.test(raw)) {
      throw new Error('❌ [FAIL-CLOSED] .env.local contiene VITE_USE_EMULATORS=false.');
    }
  }
  if (String(env.VITE_USE_EMULATORS || '').trim().toLowerCase() === 'false') {
    throw new Error('❌ [FAIL-CLOSED] VITE_USE_EMULATORS=false detectado.');
  }

  const normalizedEnv = {
    ...env,
    FIREBASE_AUTH_EMULATOR_HOST: env.FIREBASE_AUTH_EMULATOR_HOST || `127.0.0.1:${LOCAL_EMULATOR_PORTS.auth}`,
    FIRESTORE_EMULATOR_HOST: env.FIRESTORE_EMULATOR_HOST || `127.0.0.1:${LOCAL_EMULATOR_PORTS.firestore}`,
    FIREBASE_STORAGE_EMULATOR_HOST: env.FIREBASE_STORAGE_EMULATOR_HOST || `127.0.0.1:${LOCAL_EMULATOR_PORTS.storage}`,
  };

  return validateEmulatorEnv(normalizedEnv, { projectId: EMULATOR_PROJECT_ID });
}

export function isPortOpen(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

export async function probeEmulatorHub(hubPort = LOCAL_EMULATOR_PORTS.hub) {
  try {
    const res = await fetch(`http://127.0.0.1:${hubPort}/emulators`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function validateExportManifest(dirPath) {
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`❌ El directorio de persistencia no existe: ${resolved}`);
  }
  const metaPath = path.join(resolved, 'firebase-export-metadata.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`❌ Exportación incompleta o corrupta: falta firebase-export-metadata.json en ${resolved}`);
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (err) {
    throw new Error(`❌ Manifiesto JSON inválido en ${metaPath}: ${err.message}`);
  }

  if (!meta.firestore?.path || !fs.existsSync(path.join(resolved, meta.firestore.path))) {
    throw new Error(`❌ Falta carpeta firestore_export en ${resolved}`);
  }
  if (!meta.auth?.path || !fs.existsSync(path.join(resolved, meta.auth.path))) {
    throw new Error(`❌ Falta carpeta auth_export en ${resolved}`);
  }
  if (!meta.storage?.path || !fs.existsSync(path.join(resolved, meta.storage.path))) {
    throw new Error(`❌ Falta carpeta storage_export en ${resolved}`);
  }

  return meta;
}

export function getFirebaseBin() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || '';
    const cmdPath = path.join(appData, 'npm', 'firebase.cmd');
    if (fs.existsSync(cmdPath)) return cmdPath;
    return 'firebase.cmd';
  }
  return 'firebase';
}

export function getFirebaseSpawnSpec(args = []) {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || '';
    const jsEntrypoint = path.join(appData, 'npm', 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
    if (fs.existsSync(jsEntrypoint)) {
      return {
        command: process.execPath,
        args: [jsEntrypoint, ...args],
        shell: false,
      };
    }
    return {
      command: getFirebaseBin(),
      args,
      shell: true,
    };
  }
  return {
    command: 'firebase',
    args,
    shell: false,
  };
}

export function getViteSpawnSpec(args = []) {
  const jsEntrypoint = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
  if (fs.existsSync(jsEntrypoint)) {
    return {
      command: process.execPath,
      args: [jsEntrypoint, ...args],
      shell: false,
    };
  }
  const viteBin =
    process.platform === 'win32'
      ? path.resolve('node_modules/.bin/vite.cmd')
      : path.resolve('node_modules/.bin/vite');
  return {
    command: viteBin,
    args,
    shell: process.platform === 'win32',
  };
}

export function formatBackupTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function defaultExportRunner(stagingDir, projectId, cwd) {
  const relOrAbs = path.relative(cwd, stagingDir) || stagingDir;
  const spec = getFirebaseSpawnSpec(['emulators:export', relOrAbs, '--project', projectId, '--force']);
  return new Promise((resolve) => {
    const child = spawn(spec.command, spec.args, {
      cwd,
      shell: spec.shell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => { stdout += d.toString(); });
    child.stderr?.on('data', (d) => { errAppend(d); });
    function errAppend(d) { stderr += d.toString(); }
    child.on('error', (err) => resolve({ code: 1, stdout, stderr: `${stderr}\n${err.message}`.trim() }));
    child.on('close', (exitCode) => resolve({ code: exitCode ?? 1, stdout, stderr }));
  });
}

function cleanupNewFirebaseTempDirs(cwd, beforeTempDirs) {
  const afterTempDirs = fs
    .readdirSync(cwd)
    .filter((name) => name.startsWith('firebase-export-') && !beforeTempDirs.has(name));
  for (const name of afterTempDirs) {
    fs.rmSync(path.resolve(cwd, name), { recursive: true, force: true });
  }
}

function publishStagingDirectory(stagingExportDir, resolvedTarget) {
  validateExportManifest(stagingExportDir);
  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });

  const hadExistingTarget = fs.existsSync(resolvedTarget);
  const rollbackDir = `${resolvedTarget}.rollback-${Date.now()}-${process.pid}`;

  if (hadExistingTarget) {
    fs.cpSync(resolvedTarget, rollbackDir, { recursive: true });
  }

  try {
    if (hadExistingTarget) {
      fs.rmSync(resolvedTarget, { recursive: true, force: true });
    }
    fs.cpSync(stagingExportDir, resolvedTarget, { recursive: true });
    const meta = validateExportManifest(resolvedTarget);
    if (hadExistingTarget && fs.existsSync(rollbackDir)) {
      fs.rmSync(rollbackDir, { recursive: true, force: true });
    }
    return meta;
  } catch (err) {
    if (fs.existsSync(resolvedTarget)) {
      fs.rmSync(resolvedTarget, { recursive: true, force: true });
    }
    if (hadExistingTarget && fs.existsSync(rollbackDir)) {
      fs.cpSync(rollbackDir, resolvedTarget, { recursive: true });
      fs.rmSync(rollbackDir, { recursive: true, force: true });
    }
    throw err;
  }
}

/**
 * Ejecuta `firebase emulators:export` sobre un staging temporal único, valida el manifiesto
 * antes de publicar en `targetDir` y preserva respaldos/datos previos ante cualquier fallo.
 */
export async function runFirebaseExport(targetDir, projectId = EMULATOR_PROJECT_ID, options = {}) {
  const resolvedTarget = path.resolve(targetDir);
  const cwd = path.resolve(options.cwd || process.cwd());
  const exportRunner = options.exportRunner || defaultExportRunner;
  const maxAttempts = options.maxAttempts ?? 2;
  const stagingRoot = path.resolve(
    options.stagingBaseDir || path.join(cwd, '.tmp'),
    `.export-staging-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  );

  fs.mkdirSync(stagingRoot, { recursive: true });

  try {
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const stagingExportDir = path.join(stagingRoot, `attempt-${attempt}`);
      const beforeTempDirs = new Set(
        fs.readdirSync(cwd).filter((name) => name.startsWith('firebase-export-'))
      );

      const { code, stderr, stdout } = await exportRunner(stagingExportDir, projectId, cwd);

      if (code === 0) {
        try {
          return publishStagingDirectory(stagingExportDir, resolvedTarget);
        } catch (err) {
          lastError = err;
          break;
        }
      }

      // Si hubExport falló en el rename final (EPERM en Windows) tras generar firebase-export-* válido,
      // adoptamos ese directorio temporal en staging y validamos antes de publicar.
      const newTempDirs = fs
        .readdirSync(cwd)
        .filter((name) => name.startsWith('firebase-export-') && !beforeTempDirs.has(name));

      if (newTempDirs.length === 1) {
        const generatedTemp = path.resolve(cwd, newTempDirs[0]);
        try {
          validateExportManifest(generatedTemp);
          fs.cpSync(generatedTemp, stagingExportDir, { recursive: true });
          cleanupNewFirebaseTempDirs(cwd, beforeTempDirs);
          return publishStagingDirectory(stagingExportDir, resolvedTarget);
        } catch (adoptErr) {
          cleanupNewFirebaseTempDirs(cwd, beforeTempDirs);
          lastError = adoptErr;
        }
      } else {
        cleanupNewFirebaseTempDirs(cwd, beforeTempDirs);
        lastError = new Error(
          `❌ Error al exportar emuladores: ${stderr || stdout || `exit ${code}`}`
        );
      }

      const combinedOutput = `${stderr || ''}\n${stdout || ''}`;
      const isTransientRenameError = /EPERM|EBUSY|ENOTEMPTY/i.test(combinedOutput);
      if (!isTransientRenameError || attempt === maxAttempts) {
        throw lastError;
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    throw lastError || new Error('❌ Error desconocido al exportar emuladores.');
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}
