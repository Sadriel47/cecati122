import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  EMULATOR_DATA_DIR,
  LOCAL_EMULATOR_PORTS,
  validateLocalDevEnv,
  isPortOpen,
  probeEmulatorHub,
  validateExportManifest,
  getFirebaseSpawnSpec,
  getViteSpawnSpec,
  runFirebaseExport,
} from './emulatorPersistenceUtils.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status >= 100) return true;
    } catch {
      // retry
    }
    await sleep(500);
  }
  throw new Error(`❌ [FAIL-CLOSED] ${label} no respondió en ${url} dentro de ${timeoutMs / 1000}s.`);
}

async function waitForChildExit(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

async function getDescendantPidsWindows(rootPid) {
  if (process.platform !== 'win32' || !rootPid) return [];
  return new Promise((resolve) => {
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$root=${Number(rootPid)}; $procs=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $seen=@{}; $q=[System.Collections.Generic.Queue[int]]::new(); $q.Enqueue($root); while($q.Count -gt 0){ $cur=$q.Dequeue(); foreach($p in $procs){ if($p.ParentProcessId -eq $cur -and -not $seen.ContainsKey($p.ProcessId)){ $seen[$p.ProcessId]=$true; $q.Enqueue($p.ProcessId) } } }; $seen.Keys`,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let out = '';
    ps.stdout?.on('data', (d) => { out += d.toString(); });
    ps.on('close', () => {
      const pids = out
        .split(/\r?\n/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      resolve(pids);
    });
    ps.on('error', () => resolve([]));
  });
}

async function stopProcessGracefully(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;

  if (process.platform === 'win32') {
    const descendantPids = await getDescendantPidsWindows(child.pid);

    // 1) Intento de cierre ordenado sin /F
    await new Promise((resolve) => {
      const closer = spawn('taskkill', ['/PID', String(child.pid), '/T'], { stdio: 'ignore' });
      closer.on('close', resolve);
      closer.on('error', resolve);
    });
    if (await waitForChildExit(child, 3500)) {
      return true;
    }

    // 2) Si el proceso CLI no respondió a WM_CLOSE (p.ej. proceso de consola sin ventana),
    // detenemos el proceso hijo y únicamente los descendientes propios que sigan vivos.
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore if already exited
    }
    const exited = await waitForChildExit(child, 3000);
    for (const dPid of descendantPids) {
      try {
        process.kill(dPid, 'SIGTERM');
      } catch {
        // ignore if descendant already exited cleanly
      }
    }
    return exited;
  }

  child.kill('SIGINT');
  if (await waitForChildExit(child, 5000)) return true;
  child.kill('SIGTERM');
  return waitForChildExit(child, 3000);
}

async function waitForPortsClosed(ports, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const states = await Promise.all(ports.map((p) => isPortOpen(p)));
    if (states.every((open) => !open)) return [];
    await sleep(250);
  }
  const remaining = [];
  for (const p of ports) {
    if (await isPortOpen(p)) remaining.push(p);
  }
  return remaining;
}

export async function startLocalDev() {
  const validated = validateLocalDevEnv(process.env);

  const [authBusy, fsBusy, stBusy, hubBusy, viteBusy] = await Promise.all([
    isPortOpen(LOCAL_EMULATOR_PORTS.auth),
    isPortOpen(LOCAL_EMULATOR_PORTS.firestore),
    isPortOpen(LOCAL_EMULATOR_PORTS.storage),
    isPortOpen(LOCAL_EMULATOR_PORTS.hub),
    isPortOpen(LOCAL_EMULATOR_PORTS.vite),
  ]);

  let reuseEmulators = false;
  if (authBusy || fsBusy || stBusy || hubBusy) {
    const hubInfo = hubBusy ? await probeEmulatorHub(LOCAL_EMULATOR_PORTS.hub) : null;
    const hasExpectedEmulators =
      authBusy &&
      fsBusy &&
      stBusy &&
      hubInfo?.auth?.port === LOCAL_EMULATOR_PORTS.auth &&
      hubInfo?.firestore?.port === LOCAL_EMULATOR_PORTS.firestore &&
      hubInfo?.storage?.port === LOCAL_EMULATOR_PORTS.storage;

    if (!hasExpectedEmulators) {
      throw new Error(
        `❌ Conflicto de puertos en emuladores (auth:${authBusy}, firestore:${fsBusy}, storage:${stBusy}, hub:${hubBusy}). ` +
          'Detén los procesos desconocidos antes de ejecutar npm run dev:local.'
      );
    }
    reuseEmulators = true;
    console.log('♻️  Reutilizando Firebase Emulator Suite local ya activo y compatible.');
  }

  let reuseVite = false;
  if (viteBusy) {
    try {
      const res = await fetch(`http://localhost:${LOCAL_EMULATOR_PORTS.vite}/`);
      const html = await res.text();
      if (res.ok && html.includes('CECATI')) {
        reuseVite = true;
        console.log('♻️  Reutilizando servidor Vite local en http://localhost:5173/.');
      } else {
        throw new Error('Puerto 5173 ocupado por otro servicio.');
      }
    } catch {
      throw new Error('❌ El puerto 5173 está ocupado por otro proceso incompatible. Libéralo antes de continuar.');
    }
  }

  let emulatorsChild = null;
  let viteChild = null;
  let shutdownPromise = null;

  if (!reuseEmulators) {
    const hasPersistedData = fs.existsSync(EMULATOR_DATA_DIR);
    const args = ['emulators:start', '--project', validated.projectId];

    if (hasPersistedData) {
      validateExportManifest(EMULATOR_DATA_DIR);
      const relDir = path.relative(process.cwd(), EMULATOR_DATA_DIR);
      args.push(`--import=${relDir}`, `--export-on-exit=${relDir}`);
      console.log(`💾 Cargando persistencia existente desde ${relDir}`);
    } else {
      fs.mkdirSync(path.dirname(EMULATOR_DATA_DIR), { recursive: true });
      const relDir = path.relative(process.cwd(), EMULATOR_DATA_DIR);
      args.push(`--export-on-exit=${relDir}`);
      console.log(`🆕 Iniciando persistencia en ${relDir} (sin datos previos)`);
    }

    const fbSpec = getFirebaseSpawnSpec(args);
    emulatorsChild = spawn(fbSpec.command, fbSpec.args, {
      cwd: process.cwd(),
      shell: fbSpec.shell,
      stdio: ['ignore', 'inherit', 'inherit'],
    });

    try {
      await waitForHttp(`http://127.0.0.1:${LOCAL_EMULATOR_PORTS.auth}/`, 'Auth Emulator');
      await waitForHttp(`http://127.0.0.1:${LOCAL_EMULATOR_PORTS.firestore}/`, 'Firestore Emulator');
      await waitForHttp(`http://127.0.0.1:${LOCAL_EMULATOR_PORTS.storage}/`, 'Storage Emulator');
    } catch (err) {
      await stopProcessGracefully(emulatorsChild);
      throw err;
    }
  }

  if (!reuseVite) {
    const viteSpec = getViteSpawnSpec(['--host']);
    viteChild = spawn(viteSpec.command, viteSpec.args, {
      cwd: process.cwd(),
      shell: viteSpec.shell,
      env: {
        ...process.env,
        VITE_APP_ENV: 'development',
        VITE_USE_EMULATORS: 'true',
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    try {
      await waitForHttp(`http://127.0.0.1:${LOCAL_EMULATOR_PORTS.vite}/`, 'Vite Dev Server', 25000);
    } catch (err) {
      await stopProcessGracefully(viteChild);
      if (emulatorsChild) await stopProcessGracefully(emulatorsChild);
      throw err;
    }
  }

  console.log('\n✅ ENTORNO LOCAL CECATI-CMS LISTO');
  console.log(`   • App Web:        http://localhost:${LOCAL_EMULATOR_PORTS.vite}/`);
  console.log(`   • Emulator UI:    http://127.0.0.1:${LOCAL_EMULATOR_PORTS.ui}/`);
  console.log(`   • Auth Emulator:  127.0.0.1:${LOCAL_EMULATOR_PORTS.auth}`);
  console.log(`   • Firestore:      127.0.0.1:${LOCAL_EMULATOR_PORTS.firestore}`);
  console.log(`   • Storage:        127.0.0.1:${LOCAL_EMULATOR_PORTS.storage}`);
  console.log(`   • Persistencia:   ${EMULATOR_DATA_DIR}`);
  console.log('   Presiona Ctrl+C para guardar persistencia y detener los servicios.\n');

  const handleShutdown = async (signal) => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      console.log(`\n🛑 Señal ${signal} recibida. Guardando estado y deteniendo servicios...`);
      let shutdownFailed = false;

      if (viteChild) {
        const viteStopped = await stopProcessGracefully(viteChild);
        if (!viteStopped) {
          shutdownFailed = true;
          console.error('❌ Vite no terminó limpiamente durante el cierre.');
        }
      }

      if (emulatorsChild) {
        const emulatorsStillRunning =
          emulatorsChild.exitCode === null && emulatorsChild.signalCode === null;
        if (emulatorsStillRunning) {
          const hubAlive = await probeEmulatorHub(LOCAL_EMULATOR_PORTS.hub);
          if (hubAlive) {
            try {
              await runFirebaseExport(EMULATOR_DATA_DIR, validated.projectId);
              console.log(`💾 Persistencia guardada correctamente en ${EMULATOR_DATA_DIR}`);
            } catch (err) {
              shutdownFailed = true;
              console.error('❌ Error al exportar persistencia antes de cerrar:', err.message);
            }
          }
        } else {
          // Si Ctrl+C de consola cerró Firebase directamente con --export-on-exit, validar el manifiesto resultante.
          try {
            validateExportManifest(EMULATOR_DATA_DIR);
            console.log(`💾 Persistencia validada en ${EMULATOR_DATA_DIR}`);
          } catch (err) {
            shutdownFailed = true;
            console.error('❌ Persistencia inválida tras cierre de emuladores:', err.message);
          }
        }

        const emuStopped = await stopProcessGracefully(emulatorsChild);
        if (!emuStopped) {
          shutdownFailed = true;
          console.error('❌ Firebase Emulator Suite no terminó limpiamente durante el cierre.');
        }
      }

      const ownedPorts = [];
      if (!reuseEmulators) {
        ownedPorts.push(
          LOCAL_EMULATOR_PORTS.auth,
          LOCAL_EMULATOR_PORTS.firestore,
          LOCAL_EMULATOR_PORTS.storage,
          LOCAL_EMULATOR_PORTS.hub
        );
      }
      if (!reuseVite) {
        ownedPorts.push(LOCAL_EMULATOR_PORTS.vite);
      }

      if (ownedPorts.length > 0) {
        const openPorts = await waitForPortsClosed(ownedPorts, 6000);
        if (openPorts.length > 0) {
          shutdownFailed = true;
          console.error(`❌ Puertos de la sesión aún ocupados tras cierre: ${openPorts.join(', ')}`);
        }
      }

      process.exit(shutdownFailed ? 1 : 0);
    })();
    return shutdownPromise;
  };

  process.on('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });

  if (emulatorsChild) {
    emulatorsChild.on('exit', (code, sig) => {
      if (!shutdownPromise) {
        console.error(
          `❌ Firebase Emulator Suite terminó inesperadamente (code=${code}, signal=${sig}).`
        );
        void handleShutdown('EMULATOR_EXIT').then(() => process.exit(1));
      }
    });
  }

  const shutdownControl = {
    handleShutdown,
  };

  // Mantener vivo mientras los procesos hijos sigan activos
  if (emulatorsChild || viteChild) {
    await new Promise(() => {});
  }
  return shutdownControl;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  startLocalDev().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
