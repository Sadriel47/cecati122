import path from 'node:path';
import {
  EMULATOR_BACKUPS_DIR,
  LOCAL_EMULATOR_PORTS,
  validateLocalDevEnv,
  probeEmulatorHub,
  formatBackupTimestamp,
  runFirebaseExport,
} from './emulatorPersistenceUtils.mjs';

async function main() {
  const validated = validateLocalDevEnv(process.env);
  const hubInfo = await probeEmulatorHub(LOCAL_EMULATOR_PORTS.hub);
  if (!hubInfo) {
    throw new Error(
      '❌ No se detectó Firebase Emulator Hub activo en 127.0.0.1:4400. ' +
        'Inicia los emuladores (npm run dev:local) antes de ejecutar el respaldo.'
    );
  }

  const backupDir = path.join(EMULATOR_BACKUPS_DIR, `backup-${formatBackupTimestamp()}`);
  const meta = await runFirebaseExport(backupDir, validated.projectId);

  console.log(
    JSON.stringify(
      {
        ok: true,
        projectId: validated.projectId,
        backupDir,
        version: meta.version,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
