import { initializeApp, getApps, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  validateImporterTargetEnv,
  assertAllEmulatorsReachable,
  loadAndValidateSanitizedSnapshot,
  importSnapshotToFirestoreEmulator,
  verifyImportedFirestore,
  ensureSyntheticAuthUser,
  buildAndWriteImportReport,
} from './importer.mjs';

function parseArgs(argv) {
  const args = {
    input: '',
    target: '',
    replaceLocal: false,
    createSyntheticAdmin: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--input=')) args.input = arg.slice('--input='.length);
    else if (arg.startsWith('--target=')) args.target = arg.slice('--target='.length);
    else if (arg === '--replace-local') args.replaceLocal = true;
    else if (arg === '--create-synthetic-admin') args.createSyntheticAdmin = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    throw new Error('❌ Debe indicar la ruta del snapshot sanitizado con --input=.tmp/snapshots/<carpeta>');
  }

  const envConfig = validateImporterTargetEnv(process.env, {
    target: args.target || process.env.SNAPSHOT_IMPORT_TARGET || 'emulator',
  });
  await assertAllEmulatorsReachable(envConfig);

  const snapshot = loadAndValidateSanitizedSnapshot(args.input);

  const appName = `snapshot-importer-${Date.now()}`;
  const app = getApps().find((a) => a.name === appName) || initializeApp({ projectId: envConfig.projectId }, appName);

  try {
    const db = getFirestore(app);
    const auth = getAuth(app);

    const importStats = await importSnapshotToFirestoreEmulator({
      db,
      snapshot,
      TimestampClass: Timestamp,
      replaceLocal: args.replaceLocal,
    });

    const verification = await verifyImportedFirestore({ db, snapshot });
    if (!verification.passed) {
      throw new Error(`❌ Verificación posterior fallida. Faltan: ${verification.missing.join(', ')}`);
    }

    const syntheticAuth = args.createSyntheticAdmin
      ? await ensureSyntheticAuthUser({ auth })
      : null;

    const { report, reportPath } = buildAndWriteImportReport({
      snapshot,
      envConfig,
      importStats,
      verification,
      syntheticAuth,
    });

    console.log(JSON.stringify({ ok: true, reportPath, report }, null, 2));
  } finally {
    await deleteApp(app).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
