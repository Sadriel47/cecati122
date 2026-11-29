# Importador Fail-Closed de Snapshots Sanitizados (Solo Emulator Suite)

> **RESTRICCIÓN ABSOLUTA:** Este importador opera **exclusivamente** contra **Firebase Emulator Suite** (`127.0.0.1:9099`, `127.0.0.1:8080`, `127.0.0.1:9199`). Rechaza cualquier host remoto, variables de producción o credenciales de servicio reales.

---

## 1. Preparación de emuladores

Inicia Firebase Emulator Suite en una terminal:

```bash
npm run emulators
```

Asegúrate de definir en tu sesión PowerShell antes de importar:

```powershell
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199"
```

---

## 2. Formato y validaciones previas del snapshot

El directorio de entrada debe ubicarse estrictamente dentro de `.tmp/snapshots/` y contener:
- `manifest.json` con `sanitized: true`, `schemaVersion: 1`, `sanitizationVersion`, `sourceProjectId: "cecati122-c7cfb"` y `hashes` SHA-256.
- `firestore/<colección>.json` únicamente para colecciones permitidas (`courses`, `posts`, `testimonials`, `preRegistrations`, `categories`, `specialties`, `settings_contact`).

Antes de escribir, el importador verifica:
1. Ausencia de archivos adicionales no declarados y coincidencia exacta de cada SHA-256.
2. Re-ejecución del escáner de privacidad y secretos (`0` hallazgos).
3. Validación de integridad referencial y rechazo si el snapshot declara objetos binarios reales en Firebase Storage.

---

## 3. Ejecución del importador

```powershell
node scripts/data-snapshot/import-snapshot.mjs --input=.tmp/snapshots/synthetic-clean --target=emulator
```

Opciones disponibles:
- `--replace-local`: elimina documentos locales del emulador que no estén en el snapshot (desactivado por defecto para preservar datos locales ajenos al snapshot).
- `--create-synthetic-admin`: crea/actualiza el usuario sintético `snapshot.admin@cecati122.local` en Auth Emulator con Custom Claims `{ admin: true, adminLevel: "owner" }`.

---

## 4. Idempotencia y recuperación ante fallos

- Si un documento ya existe en Firestore Emulator con los mismos datos, se omite la escritura (`unchanged`).
- Si existe con datos distintos, se actualiza (`updated`).
- Si falla a mitad de ejecución, basta con re-ejecutar el mismo comando: el resultado final converge de forma idempotente sin duplicar documentos.

---

## 5. Usuario sintético local (Auth Emulator)

Nunca se copian cuentas, contraseñas ni Custom Claims de producción. Cuando se usa `--create-synthetic-admin`, la contraseña se genera aleatoriamente en memoria sin guardarse en logs ni en el reporte. Para pruebas interactivas en Emulator UI (`http://127.0.0.1:4000/auth`), puedes crear o restablecer manualmente un usuario sintético `*.local` con Custom Claims `{ "admin": true, "adminLevel": "owner" }`.

---

## 6. Limitaciones de Storage

Dado que Storage de producción no tiene bucket provisionado ni objetos activos, esta fase conserva URLs externas públicas y assets locales sanitizados, rechazando snapshots que declaren binarios reales de Storage hasta contar con una fase dedicada para binarios.
