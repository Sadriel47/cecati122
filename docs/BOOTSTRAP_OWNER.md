# Bootstrap del Administrador Propietario (CECATI-CMS)

> **ADVERTENCIA DE SEGURIDAD:** La implementación actual opera **exclusivamente** contra **Firebase Emulator Suite** (`127.0.0.1` / `localhost`). La ejecución contra Firebase de producción (`cecati122-c7cfb`) **no está habilitada** en este script y requiere autorización independiente y un procedimiento de preflight distinto.

---

## 1. Variables de entorno necesarias (solo emuladores)

| Variable | Valor requerido en local | Descripción |
|---|---|---|
| `FIREBASE_AUTH_EMULATOR_HOST` | `127.0.0.1:9099` | Host y puerto local de Auth Emulator. |
| `FIRESTORE_EMULATOR_HOST` | `127.0.0.1:8080` | Host y puerto local de Firestore Emulator. |
| `GCLOUD_PROJECT` (opcional) | `cecati122-c7cfb` | Proyecto configurado en `.firebaserc` para los emuladores. |
| `BOOTSTRAP_OWNER_EMAIL` (opcional) | `<correo-sintético>` | Alternativa a pasar `--email=<correo>` por CLI. |

**Protecciones fail-closed:**
- Si falta `FIREBASE_AUTH_EMULATOR_HOST` o `FIRESTORE_EMULATOR_HOST`, el proceso falla antes de inicializar `firebase-admin`.
- Si algún host no es `127.0.0.1` o `localhost`, el proceso falla.
- Si `NODE_ENV=production`, `VITE_APP_ENV=production`, `CF_PAGES=1`, `VITE_CF_PAGES=1` o `GOOGLE_APPLICATION_CREDENTIALS` está definida, el proceso se rechaza.
- Si Auth o Firestore Emulator no responden, el proceso se detiene sin realizar escrituras.

---

## 2. Iniciar Auth y Firestore Emulator Suite

En una terminal:

```bash
npm run emulators
```

O únicamente Auth y Firestore:

```bash
firebase emulators:start --only auth,firestore --project cecati122-c7cfb
```

Verifica que queden activos en:
- Auth Emulator: `127.0.0.1:9099`
- Firestore Emulator: `127.0.0.1:8080`
- Emulator UI: `http://127.0.0.1:4000`

---

## 3. Crear un usuario sintético para pruebas

No uses credenciales reales ni correos personales en pruebas locales. Puedes crear un usuario sintético desde Emulator UI (`http://127.0.0.1:4000/auth`) con **Email verified** marcado, o mediante una llamada local al Auth Emulator:

```powershell
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
node -e "import('firebase-admin/app').then(async ({initializeApp}) => { const {getAuth} = await import('firebase-admin/auth'); const app = initializeApp({projectId:'cecati122-c7cfb'}); await getAuth(app).createUser({ email:'owner.test@cecati122.local', password:'TestPassword123!', emailVerified:true }); console.log('Usuario sintético creado'); })"
```

---

## 4. Ejecutar el bootstrap en el emulador

En PowerShell:

```powershell
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
node scripts/bootstrap-owner.mjs --email=owner.test@cecati122.local
```

---

## 5. Repetición segura e idempotencia

El proceso usa una máquina de estados en `/system/adminBootstrap` (`pending` → `claims_assigned` → `completed`):
- Si se vuelve a ejecutar cuando ya está `completed`, devuelve `idempotent: true` sin duplicar `/adminAuditLogs` ni alterar `createdAt` en `/adminUsers/{uid}`.
- Si falló después de asignar los claims en Auth, la siguiente ejecución detecta los claims existentes, reconcilia `/system/adminBootstrap` y completa `/adminUsers/{uid}` y `/adminAuditLogs/{logId}`.
- Si ya existe otro propietario distinto, aborta explicando el conflicto sin modificar claims ni documentos.

---

## 6. Verificar claims y documentos creados

- **Emulator UI (`http://127.0.0.1:4000`):**
  - **Authentication → Users:** comprobar que el usuario tiene Custom Claims `{ "admin": true, "adminLevel": "owner" }` (y cualquier claim previo ajeno intacto).
  - **Firestore:** comprobar:
    - `/system/adminBootstrap` con `status: "completed"` y `ownerUid`.
    - `/adminUsers/{uid}` con `uid`, `email`, `adminLevel: "owner"`, `status: "active"`, `createdAt`, `updatedAt`.
    - `/adminAuditLogs/bootstrap-owner-{uid}` con `action: "OWNER_BOOTSTRAP"`.

---

## 7. Controles adicionales exigidos antes de ejecutar en producción

> **NO ejecutar en producción sin autorización expresa e independiente.**
> El argumento `--email` de `scripts/bootstrap-owner.mjs` es **exclusivamente** para usuarios sintéticos en Firebase Emulator Suite y **no** representa autorización de identidad en producción.

Antes de cualquier futura fase en producción (`cecati122-c7cfb`), se exigirá:
1. Autorización expresa del propietario del proyecto.
2. Un procedimiento y preflight de producción independiente con **identidad fija e inmutable** (`vinc.cecati122@gmail.com`) que valide:
   - Coincidencia exacta con `vinc.cecati122@gmail.com`, habilitación y `emailVerified === true` en producción.
   - Ausencia de otro propietario en `/system/adminBootstrap` y en Custom Claims de producción.
   - Confirmación explícita del Project ID `cecati122-c7cfb` y desactivación de variables de emulador.
   - Uso temporal y seguro de credenciales administrativas sin almacenarlas en el repositorio.
3. Verificación inmediata del ID token real del propietario en el frontend (`getIdTokenResult(true)`).
4. Mantenimiento de la cuenta histórica hasta confirmar acceso completo al panel.
