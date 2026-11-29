import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  validateLocalDevEnv,
  validateExportManifest,
  runFirebaseExport,
  getFirebaseSpawnSpec,
  getViteSpawnSpec,
} from '../scripts/local-dev/emulatorPersistenceUtils.mjs';
import {
  resolveSafeBackupPath,
  restoreEmulatorBackup,
} from '../scripts/local-dev/restore-backup.mjs';

test('G.3.10.2 — validateLocalDevEnv rechaza producción, CF_PAGES y hosts remotos', () => {
  const cleanEnv = {
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
  };
  const ok = validateLocalDevEnv(cleanEnv);
  assert.equal(ok.projectId, 'cecati122-c7cfb');

  assert.throws(() => validateLocalDevEnv({ ...cleanEnv, NODE_ENV: 'production' }), /FAIL-CLOSED/);
  assert.throws(() => validateLocalDevEnv({ ...cleanEnv, VITE_APP_ENV: 'production' }), /FAIL-CLOSED/);
  assert.throws(() => validateLocalDevEnv({ ...cleanEnv, CF_PAGES: '1' }), /FAIL-CLOSED/);
  assert.throws(() => validateLocalDevEnv({ ...cleanEnv, CF_PAGES_BRANCH: 'main' }), /FAIL-CLOSED/);
  assert.throws(() => validateLocalDevEnv({ ...cleanEnv, VITE_USE_EMULATORS: 'false' }), /FAIL-CLOSED/);
  assert.throws(
    () => validateLocalDevEnv({ ...cleanEnv, FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' }),
    /FAIL-CLOSED/
  );
});

test('G.3.10.2 — validateExportManifest rechaza exportaciones incompletas o corruptas', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'cecati-exp-check-'));
  try {
    assert.throws(() => validateExportManifest(path.join(tmpBase, 'missing')), /no existe/);

    const partial = path.join(tmpBase, 'partial');
    fs.mkdirSync(partial, { recursive: true });
    fs.writeFileSync(
      path.join(partial, 'firebase-export-metadata.json'),
      JSON.stringify({ auth: { path: 'auth_export' }, firestore: { path: 'firestore_export' }, storage: { path: 'storage_export' } })
    );
    assert.throws(() => validateExportManifest(partial), /firestore_export/);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('G.3.10.2 — resolveSafeBackupPath y restoreEmulatorBackup en copia aislada', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cecati-restore-iso-'));
  const backupsRoot = path.join(tmpRoot, 'backups');
  const dataDir = path.join(tmpRoot, 'emulator-data');
  const backupA = path.join(backupsRoot, 'backup-20261126-210000');

  const makeValidExport = (dir, marker) => {
    fs.mkdirSync(path.join(dir, 'auth_export'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'firestore_export'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'storage_export'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'auth_export', 'accounts.json'), JSON.stringify({ marker }));
    fs.writeFileSync(
      path.join(dir, 'firebase-export-metadata.json'),
      JSON.stringify({
        version: '13.35.1',
        auth: { path: 'auth_export' },
        firestore: { path: 'firestore_export' },
        storage: { path: 'storage_export' },
      })
    );
  };

  try {
    makeValidExport(dataDir, 'current-work');
    makeValidExport(backupA, 'backup-snapshot');

    assert.throws(
      () => resolveSafeBackupPath(path.join(tmpRoot, 'outside'), backupsRoot),
      /debe estar dentro de/
    );

    const res = await restoreEmulatorBackup({
      fromPath: backupA,
      targetDataDir: dataDir,
      backupsRoot,
      skipPortCheck: true,
      env: {},
    });

    assert.equal(res.ok, true);
    assert.ok(res.preRestoreBackup && fs.existsSync(res.preRestoreBackup));

    const restoredMarker = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'auth_export', 'accounts.json'), 'utf8')
    );
    assert.equal(restoredMarker.marker, 'backup-snapshot');

    const prevMarker = JSON.parse(
      fs.readFileSync(path.join(res.preRestoreBackup, 'auth_export', 'accounts.json'), 'utf8')
    );
    assert.equal(prevMarker.marker, 'current-work');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});


test('G.3.10.4 — runFirebaseExport preserva respaldo previo y no publica parciales ante fallo controlado', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cecati-export-fail-'));
  const backupsDir = path.join(tmpRoot, 'backups');
  const existingBackup = path.join(backupsDir, 'backup-20261126-210000');
  const newTarget = path.join(backupsDir, 'backup-20261126-220000');

  const writeValid = (dir, marker) => {
    fs.mkdirSync(path.join(dir, 'auth_export'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'firestore_export'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'storage_export'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'auth_export', 'accounts.json'), JSON.stringify({ marker }));
    fs.writeFileSync(
      path.join(dir, 'firebase-export-metadata.json'),
      JSON.stringify({
        version: '13.35.1',
        auth: { path: 'auth_export' },
        firestore: { path: 'firestore_export' },
        storage: { path: 'storage_export' },
      })
    );
  };

  try {
    writeValid(existingBackup, 'intact-prior');

    // Fallo 1: el exportador falla (ej. error de red/hub)
    await assert.rejects(
      () =>
        runFirebaseExport(newTarget, 'cecati122-c7cfb', {
          cwd: tmpRoot,
          stagingBaseDir: tmpRoot,
          maxAttempts: 1,
          exportRunner: async () => ({ code: 1, stdout: '', stderr: 'EPERM: operation not permitted' }),
        }),
      /Error al exportar emuladores/
    );
    assert.equal(fs.existsSync(newTarget), false);

    // Fallo 2: el exportador produce manifiesto incompleto -> no publica ni sobrescribe destino existente
    await assert.rejects(
      () =>
        runFirebaseExport(existingBackup, 'cecati122-c7cfb', {
          cwd: tmpRoot,
          stagingBaseDir: tmpRoot,
          maxAttempts: 1,
          exportRunner: async (stagingDir) => {
            fs.mkdirSync(stagingDir, { recursive: true });
            fs.writeFileSync(
              path.join(stagingDir, 'firebase-export-metadata.json'),
              JSON.stringify({ auth: { path: 'auth_export' }, firestore: { path: 'firestore_export' }, storage: { path: 'storage_export' } })
            );
            return { code: 0, stdout: 'OK', stderr: '' };
          },
        }),
      /firestore_export/
    );

    const preserved = JSON.parse(
      fs.readFileSync(path.join(existingBackup, 'auth_export', 'accounts.json'), 'utf8')
    );
    assert.equal(preserved.marker, 'intact-prior');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('G.3.10.4 — runFirebaseExport adopta firebase-export-* válido tras EPERM de rename y limpia temporales', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cecati-export-adopt-'));
  const targetDir = path.join(tmpRoot, 'backups', 'backup-adopted');

  try {
    const meta = await runFirebaseExport(targetDir, 'cecati122-c7cfb', {
      cwd: tmpRoot,
      stagingBaseDir: tmpRoot,
      maxAttempts: 1,
      exportRunner: async (_stagingDir, _projectId, cwd) => {
        const orphanTemp = path.join(cwd, 'firebase-export-999999');
        fs.mkdirSync(path.join(orphanTemp, 'auth_export'), { recursive: true });
        fs.mkdirSync(path.join(orphanTemp, 'firestore_export'), { recursive: true });
        fs.mkdirSync(path.join(orphanTemp, 'storage_export'), { recursive: true });
        fs.writeFileSync(
          path.join(orphanTemp, 'firebase-export-metadata.json'),
          JSON.stringify({
            version: '13.35.1',
            auth: { path: 'auth_export' },
            firestore: { path: 'firestore_export' },
            storage: { path: 'storage_export' },
          })
        );
        return { code: 1, stdout: '', stderr: 'EPERM: operation not permitted, rename' };
      },
    });

    assert.equal(meta.version, '13.35.1');
    assert.equal(fs.existsSync(targetDir), true);
    assert.equal(fs.existsSync(path.join(tmpRoot, 'firebase-export-999999')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('G.3.10.4 — getFirebaseSpawnSpec y getViteSpawnSpec evitan shell:true cuando existen entrypoints JS', () => {
  const viteSpec = getViteSpawnSpec(['--host']);
  assert.equal(viteSpec.shell, false);
  assert.equal(viteSpec.command, process.execPath);

  const fbSpec = getFirebaseSpawnSpec(['--version']);
  if (fs.existsSync(path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js'))) {
    assert.equal(fbSpec.shell, false);
    assert.equal(fbSpec.command, process.execPath);
  }
});
