import { initializeApp, getApps, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { validateEmulatorEnv, assertEmulatorsReachable } from './bootstrap/validateEmulatorEnv.mjs';
import { runOwnerBootstrap } from './bootstrap/ownerBootstrap.mjs';

function parseCliArgs(argv) {
  let email = process.env.BOOTSTRAP_OWNER_EMAIL || '';
  for (const arg of argv) {
    if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length);
    }
  }
  return { email: email.trim() };
}

async function main() {
  const { email } = parseCliArgs(process.argv.slice(2));
  if (!email) {
    throw new Error('❌ Debe indicar el correo sintético con --email=correo@ejemplo.local o BOOTSTRAP_OWNER_EMAIL.');
  }

  // Validación fail-closed antes de inicializar Firebase Admin SDK
  const envConfig = validateEmulatorEnv(process.env);
  await assertEmulatorsReachable(envConfig);

  const appName = `bootstrap-owner-emulator-${Date.now()}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing || initializeApp({ projectId: envConfig.projectId }, appName);

  try {
    const auth = getAuth(app);
    const db = getFirestore(app);
    const result = await runOwnerBootstrap({
      auth,
      db,
      ownerEmail: email,
    });

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: envConfig.mode,
          projectId: envConfig.projectId,
          ...result,
        },
        null,
        2
      )
    );
  } finally {
    await deleteApp(app).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
