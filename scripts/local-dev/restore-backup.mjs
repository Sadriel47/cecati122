import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EMULATOR_DATA_DIR,
  EMULATOR_BACKUPS_DIR,
  LOCAL_EMULATOR_PORTS,
  validateLocalDevEnv,
  isPortOpen,
  validateExportManifest,
  formatBackupTimestamp,
} from './emulatorPersistenceUtils.mjs';

export function resolveSafeBackupPath(rawFrom, backupsRoot = EMULATOR_BACKUPS_DIR) {
  if (!rawFrom || typeof rawFrom !== 'string') {
    throw new Error('❌ Debes indicar la ruta del respaldo con --from=<ruta>.');
  }
  const resolvedRoot = path.resolve(backupsRoot);
  const resolvedFrom = path.resolve(rawFrom);
  const rel = path.relative(resolvedRoot, resolvedFrom);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(
      `❌ [FAIL-CLOSED] La ruta de respaldo debe estar dentro de ${resolvedRoot}. Recibido: ${resolvedFrom}`
    );
  }
  return resolvedFrom;
}

export async function restoreEmulatorBackup({
  fromPath,
  targetDataDir = EMULATOR_DATA_DIR,
  backupsRoot = EMULATOR_BACKUPS_DIR,
  skipPortCheck = false,
  env = process.env,
} = {}) {
  validateLocalDevEnv(env);

  if (!skipPortCheck) {
    const busy = await Promise.all([
      isPortOpen(LOCAL_EMULATOR_PORTS.auth),
      isPortOpen(LOCAL_EMULATOR_PORTS.firestore),
      isPortOpen(LOCAL_EMULATOR_PORTS.storage),
      isPortOpen(LOCAL_EMULATOR_PORTS.hub),
    ]);
    if (busy.some(Boolean)) {
      throw new Error(
        '❌ Los emuladores están en ejecución. Detén npm run dev:local antes de restaurar un respaldo.'
      );
    }
  }

  const safeFrom = resolveSafeBackupPath(fromPath, backupsRoot);
  validateExportManifest(safeFrom);

  const resolvedTarget = path.resolve(targetDataDir);
  let preRestoreBackup = null;
  if (fs.existsSync(resolvedTarget)) {
    fs.mkdirSync(path.resolve(backupsRoot), { recursive: true });
    preRestoreBackup = path.join(path.resolve(backupsRoot), `pre-restore-${formatBackupTimestamp()}`);
    fs.cpSync(resolvedTarget, preRestoreBackup, { recursive: true });
    fs.rmSync(resolvedTarget, { recursive: true, force: true });
  }

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  fs.cpSync(safeFrom, resolvedTarget, { recursive: true });
  validateExportManifest(resolvedTarget);

  return {
    ok: true,
    restoredFrom: safeFrom,
    targetDataDir: resolvedTarget,
    preRestoreBackup,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const fromArg = process.argv.find((a) => a.startsWith('--from='))?.slice('--from='.length);
  restoreEmulatorBackup({ fromPath: fromArg })
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(err?.message || err);
      process.exit(1);
    });
}
