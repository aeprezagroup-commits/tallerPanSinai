# Informe de Hardening — Taller Pan Sinaí

**Base normativa:** SOC 2 Trust Services Criteria (CC-series) e ISO/IEC 27001:2022 (Anexo A)
**Tipo:** Preventivo / interno — sin auditoría ni certificación externa en plazo
**Fecha:** 12 de diciembre de 2026 · **Versión de app:** 1.1.20
**Alcance técnico:** aplicación React + Firebase Hosting/Firestore/Storage y su cadena de suministro

> **Aviso de alcance.** Este informe cubre el **hardening técnico** y su trazabilidad.
> No constituye un ISMS: faltan política de seguridad formal, análisis de riesgos,
> Statement of Applicability y plan de acción con propietarios. Esos ítems se listan
> como brechas organizacionales en la sección 6.

---

## 1. Resumen ejecutivo

La superficie de ataque está **sólida en el plano técnico**: control de acceso por
defecto denegado en las dos bases de datos, autenticación con bloqueo por fuerza bruta,
política de contraseñas, cabeceras de seguridad completas y **Content-Security-Policy
enforceado**. El endurecimiento de esta iteración cerró las cinco brechas técnicas
abiertas que se habían identificado.

> ✅ **Respaldo y restauración verificados (12 y 15 dic 2026):** se descubrió que el
> respaldo automático **nunca había funcionado** (sus 2 ejecuciones programadas
> fallaron: secretos ausentes y `fotos/` en `.gitignore`). Se corrigió todo —
> **ejecución #9 en verde**: 41 fotos, 11 vehículos y 20 órdenes descargados y
> versionados en el repo (`dabddc4`), con integridad WebP verificada 41/41.
> **B-03 se cerró el 15 dic 2026** con la **ejecución #10**: la restauración se probó
> en CI (`--comparar`) y **las 41 fotos vivas coinciden byte a byte** con el respaldo;
> RTO/RPO fijados en §3.7.

| Dimensión | Estado | Comentario |
|---|---|---|
| Control de acceso (datos) | ✅ Fuerte | Default-deny + validación de esquema por colección |
| Autenticación y sesión | ✅ Fuerte | Bloqueo 5 intentos/15 min · cierre por inactividad 15 min |
| Cabeceras y CSP | ✅ Cerrado en esta iteración | CSP con validación de enforcement |
| Resiliencia de la UI | ✅ Cerrado en esta iteración | `ErrorBoundary` en todas las rutas |
| Higiene de logs | ✅ Cerrado en esta iteración | PII (email) enmascarado |
| Terceros / fuga de datos | ✅ Cerrado en esta iteración | QR local; sin salidas a servicios externos |
| Gestión de cambios | ✅ Cerrado en esta iteración | **CI** en cada push/PR: lint + build + audit |
| Monitoreo y respuesta | ⚠️ Parcial | Bitácora local; sin centralización ni alertas |
| BCP / recuperación | ✅ Cerrado el 15 dic 2026 | Respaldo operativo (41 fotos) **y restauración probada byte a byte en CI**; RTO/RPO fijados en §3.7 → **B-03 cerrada** |
| Documentación ISMS | ❌ No iniciado | Fuera del alcance acordado |

**Nivel de madurez técnico estimado: alto.** Se cerraron las cinco brechas técnicas
identificadas (CSP, resiliencia, PII en logs, tercero externo, ausencia de CI).
Las brechas restantes son de tipo **organizacional y operacional**, no de código.

---

## 2. Controles endurecidos en esta iteración

### 2.1 Content-Security-Policy (nuevo)

**Archivo:** `firebase.json:47-49`

Se añadió la directiva CSP que faltaba — era la **única cabecera de seguridad ausente**
(`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` y
`Strict-Transport-Security` ya existían).

```
default-src 'self'
script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com
font-src 'self' https://fonts.gstatic.com data:
img-src 'self' data: blob: https://firebasestorage.googleapis.com
connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com
              https://securetoken.googleapis.com https://firebasestorage.googleapis.com
              https://www.googleapis.com
worker-src 'self' blob: · frame-src 'self' · object-src 'none'
base-uri 'self' · form-action 'self' · frame-ancestors 'self'
upgrade-insecure-requests
```

**Decisiones y su justificación:**

| Directiva | Motivo |
|---|---|
| `script-src 'self'` | `index.html:24` sólo carga un módulo externo; **sin scripts inline**, por lo que no se requiere `'unsafe-inline'` ni nonce |
| `'wasm-unsafe-eval'` | `heic-to`/`heic2any` (`src/utils/imagenUtils.js:46,59`) compilan WebAssembly; sin este token la subida de fotos iPhone se rompería |
| `'unsafe-eval'` en `script-src` | Los convertidores HEIC ejecutan su decodificador WASM **dentro de workers blob** que usan `new Function`; sin este token el navegador los bloqueaba en producción: `heic-to` fallaba y `heic2any` **se colgaba indefinidamente** (dejando la subida en 120 s). Concesión acordada: la app no usa `eval` en código propio, sólo estos decodificadores de terceros |
| `'unsafe-inline'` en `style-src` | React aplica estilos inline masivamente; es la concesión habitual y de riesgo bajo (no permite ejecución de scripts) |
| `img-src … data: blob:` | Fotos almacenadas como DataURL y previsualizaciones con `URL.createObjectURL` |
| ~~`api.qrserver.com`~~ | **Eliminado**: el QR se genera localmente desde esta iteración (§2.4) |
| `worker-src blob:` | Reserva para decodificadores HEIC que crean workers desde blob |

**Verificación ejecutada** (servidor local replicando los headers de `firebase.json`
sobre el build real de producción):

| Prueba | Resultado |
|---|---|
| Cabecera presente en `/` y `/index.html` | ✅ |
| Inyección de `<script>` con código inline | ✅ **Bloqueado** por el navegador, violación registrada en consola |
| Login / `identitytoolkit.googleapis.com` | ✅ HTTP 200 bajo CSP |
| Firestore `Listen/channel` | ✅ HTTP 200 (los `ERR_ABORTED` son abortos por navegación, no bloqueos) |
| Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) | ✅ Cargan |
| QR externo `api.qrserver.com` | ✅ Cargaba (validación previa al cierre de B-04; hoy el dominio ya **no** está permitido) |
| Violaciones CSP orgánicas | ✅ **Ninguna** (la única fue la inyectada a propósito) |

### 2.2 ErrorBoundary — contención de fallos de render (nuevo)

**Archivos:** `src/components/ErrorBoundary.jsx` · montaje en `src/App.jsx:50,118`

Antes no existía ningún `componentDidCatch` en la aplicación: un error de render en
cualquier ruta dejaba **pantalla en blanco** hasta que el usuario recargaba a mano.
Ahora el fallo queda acotado a la ruta afectada y se ofrecen tres salidas:
*Reintentar*, *Recargar página* y *Volver al inicio*. La sesión no se pierde.

- Va **dentro** del `<Router>` para que los enlaces funcionen.
- Envuelve `<PuertaDeSeguridad>` para cubrir también la puerta de rutas.
- Los errores de datos/async ya gestionados con `try/catch` por página **no** llegan aquí.
- El detalle se registra en consola, **sin enviar nada a servicios externos**
  (evita filtrar datos de la aplicación).

### 2.3 Enmascareo de PII en logs

**Archivo:** `src/services/authFirebase.js:17-28` y llamadas en `:128, :234, :244`

Tres `console.warn` registraban el **correo completo** de los usuarios. Ahora se aplica
`emailEnmascarado()` → `ad***@pansinai.com`. Se conserva el detalle diagnóstico
(necesario para la migración de identidades) sin exponer PII en consola.

Relacionado con el control existente `sinPassword()` (`src/context/AuthProvider.jsx:30`),
que ya eliminaba contraseñas de los objetos de usuario en el estado de la aplicación.

### 2.4 Generación local de QR — cierre de la brecha B-04

**Archivos:** `src/utils/qr.js` (nuevo) · `src/pages/Admin.jsx:71,210-230,1605` · `firebase.json` (CSP)

Antes la placa del vehículo se enviaba a **`api.qrserver.com`**, un tercero sin acuerdo
de confidencialidad: era el **único punto en que datos de negocio salían de la
infraestructura controlada** (SOC 2 CC6.1/CC9.2 · ISO A.5.14, A.5.31).

Ahora el QR se calcula **en el propio navegador**:

- Nueva utilidad `generarQrDataURL()` que dibuja el código en un `<canvas>` y
  devuelve una data URL PNG.
- `qrcode-generator@2.0.4` (MIT, **11.2 kB gzip**) con **import dinámico**: sólo se
  descarga cuando alguien abre el modal, así que no afecta la carga inicial.
- `api.qrserver.com` **eliminado del CSP** (`img-src` ya no lo permite) — el control
  es enforceable, no sólo documentado.
- Escala **entera** en el dibujo (`floor(tamaño / totalMódulos)`): los módulos caen
  sobre píxeles exactos y el código sale nítido al imprimir.
- Fondo blanco explícito, para que lea igual esté o no en modo oscuro.
- Estados de carga y de error visibles en el modal, con `try/catch` propio.

### 2.5 Integración continua — cierre de la brecha B-02

**Archivo:** `.github/workflows/validacion.yml` (nuevo)

Era la brecha técnica más importante que quedaba: existía **un único workflow**
(el de respaldo) y **nada** validaba lint, build o vulnerabilidades antes de
llegar a producción. Un error o una dependencia vulnerable podían desplegarse
sin detección previa (SOC 2 CC8.1 · ISO A.8.8, A.8.29, A.8.32).

El nuevo pipeline se ejecuta en **cada push y cada pull request** a `main`:

| Paso | Comando | Bloquea si… |
|---|---|---|
| 1 | `npm ci` | El lockfile no está en sincronía con `package.json` |
| 2 | `npm run lint` | Hay errores de `oxlint` (incluye `no-undef`) |
| 3 | `npm run build` | La compilación de producción falla |
| 4 | `npm audit --audit-level=high` | Hay vulnerabilidades **high/critical** |

Detalles de diseño:

- `permissions: contents: read` — mínimo privilegio; el workflow no puede escribir.
- `concurrency` con `cancel-in-progress` — cancela ejecuciones obsoletas del mismo ref.
- `timeout-minutes: 15` — no puede quedarse colgado consumiendo cuota.
- `actions/checkout@v4` + `actions/setup-node@v4` con `cache: npm` — versiones fijadas.
- Node 24, igual que el entorno de desarrollo local (evita discrepancias).
- **El despliegue NO está en el pipeline a propósito**: se mantiene como acción manual
  y deliberada, igual que hasta ahora.

**Validación local del pipeline completo:** `npm ci` (169 paquetes) → `lint` 0/0 →
`build` ✅ → `audit --audit-level=high` **0 vulnerabilities**. Lockfile verificado en
sincronía: 10 dependencias y 5 devDependencies, 0 faltantes, 0 sobrantes, 0 versiones
discrepantes.

---

## 3. Controles preexistentes verificados (evidencia)

### 3.1 Control de acceso a datos

| Control | Evidencia |
|---|---|
| **Default-deny global** en Firestore | `firestore.rules:39` abre el árbol; `firestore.rules:395` `match /{document=**}` niega todo lo no listado |
| **Sólo 9 colecciones** existentes, cada una con validación de esquema | `firestore.rules:157,173,193,220,248,277,304,321,353` |
| Sesión abierta exigida en toda operación | Cabecera FASE 2, `firestore.rules:12-16` |
| Datos financieros y de auditoría sólo con sesión real | `sesionReal()` — `gastos_vehiculo`, `bitacora`, `metricas` (`:17-20`) |
| **Sin campo `password`** writable en `usuarios` | Validación de esquema en `firestore.rules:157+` |
| **Anti auto-promoción de rol** | No es posible escribir el propio `rol` (`firestore.rules`) |
| Escritura propia segura | `actualizacionPropiaSegura` |
| **Storage default-deny** | `storage.rules:60-61` → `allow read, write: if false` |
| Sólo 2 rutas permitidas | `storage.rules:38` (`ordenes/`) y `:49` (`vehiculos/`) |
| Escritura exige **rol operativo activo** | `esUsuarioOperativo()` en `storage.rules:41,45,52,56` |
| Límite de tipo y tamaño | `contentType image/*`, < 10 MB (`storage.rules` cabecera y validación) |

**29 directivas `allow`** en Firestore y **6** en Storage, todas condicionales.

### 3.2 Autenticación, sesión y contraseñas

| Control | Evidencia |
|---|---|
| **Bloqueo por fuerza bruta** — 5 fallos → 15 min | `src/utils/intentosLogin.js:2-3`; usado en `Login.jsx:45-47` y `AuthProvider.jsx:235-236` |
| **Cierre por inactividad** 15 min con aviso 60 s antes | `src/components/ControlSesion.jsx:10-11,37,68-75` |
| **Política de contraseña**: ≥ 8, mayúscula, especial, sin espacios, máx. 64 | `src/utils/passwords.js:3,34-48` (`PASSWORD_MINIMA = 8`) |
| Piso de plataforma Firebase (6) respetado sin relajar la política propia | `src/services/authFirebase.js:15` (`PASSWORD_MINIMA_AUTH = 6`) — coherente: la política propia es **más estricta** |
| Contraseña temporal generada con entropía y sin arranque en especial | `src/utils/passwords.js:52-80` |
| Cambio de contraseña obligatorio en circunstancias definidas | `src/components/CambioPasswordObligatorio.jsx` |
| Hash bcrypt con costo 10 en el espejo local | `src/utils/passwords.js:7,13-15` |
| Sesión anónima **no** puede escribir | Reglas FASE 2, `firestore.rules:12-16` |

### 3.3 Autorización por roles

| Control | Evidencia |
|---|---|
| Funciones de permiso centralizadas | `src/services/permisosService.js:73-91` (`puedeModificarOrden`, `puedeReactivarOrden`, `puedeCambiarEstadoActividad`) |
| Desactivación de cuentas (`activo`) evaluada en reglas | `firestore.rules` — FASE 4 |
| Consola de soporte acotada a superadmin | `src/components/RutaConsolaSoporte.jsx:8-14` |
| Ruta `/admin-secreto/bitacora` protegida | `src/App.jsx:100-106` |
| Roles: `superadmin`/`encargado`/`mecanico`/`recepcion` | `permisosService.js` y `AuthProvider.jsx:49` |

### 3.4 Cabeceras de seguridad (completas)

`firebase.json:18-47` — para `**`:

| Cabecera | Valor |
|---|---|
| `Cache-Control` | `no-store` (documentos) / `immutable` 1 año (assets con hash) |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=(), payment=()` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| **`Content-Security-Policy`** | **Añadida en esta iteración** (§2.1) |

### 3.5 Gestión de secretos y configuración

| Control | Evidencia |
|---|---|
| `.env` fuera de control de versiones | `.gitignore:9-12` (`.env`, `.env.*`, con excepción de `.env.example`) |
| `.env.example` sin valores reales | `.env.example:6-11` — sólo placeholders vacíos |
| **Cero secretos hardcodeados** en `src/` | Búsqueda de `apikey`, `password`, `Bearer`, `sk_live`, `secret_key` → **0 coincidencias** |
| `index.html` sin scripts inline | `index.html:24` — único `<script type="module" src=…>` (habilita CSP estricto) |
| Sin `innerHTML`, `dangerouslySetInnerHTML`, `eval` ni `document.write` | Búsqueda en `src/` → **0 coincidencias** |
| Sin `target="_blank"` sin `rel="noopener"` | Búsqueda → **0 coincidencias** (sin riesgo de tabnabbing) |
| `autocomplete` correcto en credenciales | `Login.jsx:235,266` (`username`/`current-password`); `new-password` en cambios |

### 3.6 Ingeniería y cadena de suministro

| Control | Evidencia |
|---|---|
| **0 vulnerabilidades** en dependencias | `npm audit` → `found 0 vulnerabilities` |
| Dependencias retiradas | `tesseract.js` eliminada; `chart.js` eliminada |
| Overrides de seguridad | `@grpc/grpc-js ^1.14.7` en `package.json` |
| Lint estricto como control preventivo | `.oxlintrc.json` — `no-undef: error`, `env browser`, override `scripts/**/*.mjs` |
| Bundles diferidos por ruta | `React.lazy` en 14 rutas + `Suspense` en `Layout.jsx:274`; bundle 851 → 359 kB |
| Config de build sin `sourcemap` en producción | `vite.config.js` — no declara `sourcemap` (por defecto `false`) |

### 3.7 Disponibilidad y respaldo

> ✅ **Verificado el 12 dic 2026:** tras corregir los tres defectos de **B-03**,
> la ejecución manual **#9 pasó con los 8 pasos en verde** y publicó el commit
> `dabddc4` ("Respaldo automático 2026-12-12 20:10 UTC") con **41 fotos WebP**
> (11 vehículos, 20 órdenes, 749 KB) y el manifiesto actualizado a `fotos: 41`.
>
> ✅ **Restauración probada el 15 dic 2026** (ejecución manual **#10**, en verde):
> el paso `verificar-restauracion.mjs --comparar` corrió **en CI, con los secretos**,
> y publicó la anotación *"41 fotos reconstruidas en 11 documentos; **41 fotos vivas
> coinciden byte a byte**; doc. más grande 243 631 bytes; verificación en 745 ms"*.
> Es la prueba bidireccional que faltaba: **foto viva sin respaldar → error** y
> **respaldo distinto de lo vivo → error**.

| Control | Evidencia | Estado |
|---|---|---|
| **Respaldo automático de fotos** | `.github/workflows/respaldo-fotos.yml:16-19` — cron `0 7 1,16 * *` (1 y 16 de cada mes) + `workflow_dispatch` | ✅ **Funciona** — ejecución #9 en verde (12 dic 2026) |
| **Prueba de restauración en cada ejecución** | `scripts/verificar-restauracion.mjs` — corre *antes* de commitear; `--comparar` en CI = byte a byte con Firestore vivo | ✅ **Cerrada** — anotación de CI del 15 dic 2026: 41/41 fotos coinciden |
| Credenciales del respaldo en **GitHub Secrets** | `FIREBASE_AUTH_EMAIL` / `FIREBASE_AUTH_PASSWORD` — cuenta dedicada `respaldo@pansinai.com` | ✅ Configuradas y probadas |
| Concurrencia y timeout del job | `respaldo-fotos.yml:24-26,32` | ✅ Configurado |
| Manifiesto de respaldo versionado (sin datos sensibles) | `.respaldo-manifiesto.json` — 11 vehículos, 21 órdenes, 41 fotos (15 dic 2026) | ✅ Versionado y consistente con los archivos |
| Espejo local de datos como respaldo degradado | `src/firebase/repositorio.js` | ✅ Preexistente |

#### RTO / RPO fijados (15 dic 2026)

Cifras **medidas** en la ejecución #10; las estimadas están marcadas como tales.

| Métrica | Valor | Origen |
|---|---|---|
| **RPO — pérdida máxima aceptable** | **15 días** con el calendario automático (días 1 y 16, 07:00 UTC) | `respaldo-fotos.yml:16-19` |
| **RPO operativo** | **≤ 1 jornada** si se pulsa *Run workflow* al cierre de días críticos (disponible siempre) | `workflow_dispatch` — usado el 12 y 15 dic 2026 |
| **RTO — tiempo de reconstrucción** | **745 ms** para reconstruir los 11 documentos (41 fotos) desde el repo | anotación de CI, 15 dic 2026 |
| **RTO — respaldo completo + verificación** | **13 s** (descarga, verificación byte a byte y commit) | duración de la ejecución #10 |
| **RTO — restauración a producción** | *estimado:* **pocos minutos** — 749 KB en total; el cuello de botella es la subida a Firestore/Storage, que **aún no está automatizada** | estimación por magnitud, no medido |
| **Volumen de referencia** | 41 fotos · 11 documentos · 766 412 bytes · doc. mayor 243 631 bytes | anotación de CI, 15 dic 2026 |

> **Pendiente derivado:** automatizar la subida de vuelta a Firestore/Storage
> (hoy la restauración reconstruye los documentos y verifica la coincidencia, pero
> la reescritura en producción es manual). Al automatizarla, el RTO estimado pasa
> a estar medido.

### 3.8 Trazabilidad

| Control | Evidencia |
|---|---|
| Bitácora de cambios de estado de OT | `registrarBitacora` + `TIPOS_BITACORA.ORDEN` — `ordenesService.js:23,266,506,695,883` |
| Bitácora de reapertura de actividad | `reabrirActividad()` — `ordenesService.js` |
| Campo bloqueado omitido en actualizaciones | `ordenesService.js:421` |

---

## 4. Mapa de controles — SOC 2 (Trust Services Criteria)

| Criterio | Descripción | Estado | Evidencia / brecha |
|---|---|---|---|
| **CC1.0–CC1.5** | Entorno de control, integridad, supervisión, estructura, competencia, responsabilidad | ⚠️ Parcial | Roles definidos en app (`permisosService.js`); **falta política formal y responsables designados** → **B-01** |
| **CC2.0–CC2.2** | Comunicación interna y externa | ❌ No implementado | Sin canal ni política de comunicación de seguridad → **B-01** |
| **CC3.0–CC3.5** | Evaluación de riesgos: objetivos, identificación, fraude, valoración, respuesta | ❌ No implementado | Sin análisis de riesgos documentado → **B-01** |
| **CC4.0–CC4.2** | Monitoreo continuo y evaluación de deficiencias | ⚠️ Parcial | Bitácora local + `npm audit`; **sin centralización ni alertas** → **B-05** |
| **CC5.0–CC5.3** | Actividades de control: selección, tecnología, despliegue de políticas | ✅ / ⚠️ | Controles técnicos sólidos (§3); **falta despliegue formal de política** → **B-01** |
| **CC6.1** | Seguridad lógica de acceso | ✅ Implementado | Reglas default-deny (§3.1), CSP (§2.1) |
| **CC6.2** | Alta y baja de usuarios | ✅ Implementado | `activo` evaluado en reglas; alta con validación |
| **CC6.3** | Autorización | ✅ Implementado | `permisosService.js:73-91` |
| **CC6.4** | Revocación de acceso oportuna | ✅ Implementado | Flag `activo` en reglas Firestore y Storage |
| **CC6.5** | Autenticación | ✅ Implementado | Firebase Auth + bloqueo 5/15 min + política de contraseña (§3.2) |
| **CC6.6** | Amenazas externas | ✅ Implementado | CSP, cabeceras, dependencias auditadas |
| **CC6.7** | Transmisión y protección de datos en tránsito | ✅ Implementado | HTTPS + HSTS (§3.4) |
| **CC6.8** | Prevención/detección de malware | ⚠️ Parcial | Sin endpoint antivirus gestionable (app web) → **B-06** |
| **CC7.0–CC7.2** | Operaciones, desviaciones de configuración, monitoreo | ⚠️ Parcial | `ErrorBoundary`, lint estricto, bitácora; **sin monitoreo central** → **B-05** |
| **CC7.3** | Respuesta a incidentes | ❌ No implementado | Sin plan de respuesta ni clasificación → **B-01** |
| **CC7.4** | Recuperación | ✅ | Respaldo **y restauración probados**: 41/41 fotos coinciden byte a byte en CI (15 dic 2026); RTO/RPO en §3.7 → **B-03 cerrada** |
| **CC8.1** | Autorización y aprobación de cambios | ✅ Implementado | Historial Git + **CI en cada push/PR** (`.github/workflows/validacion.yml`); despliegue manual deliberado → §2.5 |
| **CC9.1** | Mitigación de riesgos de interrupción | ✅ | Respaldo programado **operativo desde 12 dic 2026**; RTO/RPO fijados (§3.7) → **B-03 cerrada** |
| **CC9.2** | Riesgo de terceros (proveedores) | ✅ Implementado | **Cero salidas a terceros**: el QR se genera localmente (§2.4). Firebase/Google Cloud y GitHub quedan como únicos proveedores |

---

## 5. Mapa de controles — ISO/IEC 27001:2022 (Anexo A)

### A.5 — Controles organizacionales

| Ctrl | Descripción | Estado |
|---|---|---|
| A.5.1 | Políticas de seguridad de la información | ❌ → **B-01** |
| A.5.2 | Roles y responsabilidades de seguridad | ⚠️ Roles técnicos sí; asignación formal no → **B-01** |
| A.5.3 | Segregación de funciones | ✅ Roles diferenciados (`permisosService.js`) |
| A.5.4 | Responsabilidades de gestión | ❌ → **B-01** |
| A.5.7 | Capacidad (concienciación y formación) | ❌ → **B-01** |
| A.5.9 | Inventario de información y activos | ⚠️ Activos técnicos identificados en este informe |
| A.5.10 | Aceptable uso de información y activos | ❌ → **B-01** |
| A.5.11 | Devolución de activos | ❌ → **B-01** |
| A.5.12 | Clasificación de la información | ⚠️ Reglas distinguen datos financieros/auditoría; sin taxonomía formal → **B-01** |
| A.5.13 | Etiquetado de la información | ❌ → **B-01** |
| A.5.14 | Transferencia de información | ✅ Sin transferencias a terceros (QR local, §2.4); HTTPS/HSTS |
| A.5.15 | Control de acceso | ✅ §3.1, §3.3 |
| A.5.16 | Gestión de identidad y autenticación | ✅ §3.2 |
| A.5.17 | Autenticación de información de seguridad | ⚠️ sin verificación de integridad documentada |
| A.5.18 | Derechos de acceso | ✅ §3.3 |
| A.5.19 | Seguridad en información/cloud | ⚠️ Firebase gestionado; proveedor sin evaluación formal → **B-04** (residual) |
| A.5.20 | Seguridad de redes e información | ✅ CSP, cabeceras, HTTPS |
| A.5.21 | Seguridad de la cadena de suministro | ✅ **CI con `npm audit` en cada push/PR** (§2.5) |
| A.5.23 | Seguridad en servicios cloud | ⚠️ Firebase/GitHub sin evaluación formal → **B-04** (residual) |
| A.5.24–26 | Planificación, implementación y cambio | ✅ Pipeline de validación + despliegue manual (§2.5) |
| A.5.29 | Continuidad de la información | ✅ | Respaldo operativo **y restauración probada en CI** (15 dic 2026) → **B-03 cerrada** |
| A.5.30 | Planificación ante desastres | ✅ | RTO/RPO fijados en §3.7 → **B-03 cerrada** |
| A.5.31 | Acuerdos legales y contractuales | ❌ → **B-04** (residual) |
| A.5.34 | Privacidad y PII | ⚠️ `sinPassword`, email enmascarado (§2.3); sin aviso de privacidad → **B-01** |
| A.5.36 | Cumplimiento de políticas | ❌ → **B-01** |
| A.5.37 | Documentación operativa | ⚠️ Este informe y `CONFIGURACION_FIREBASE.md` |
| A.5.38 | Información de suplantación | ⚠️ CSP `form-action 'self'`, `base-uri 'self'` |

### A.6 — Controles de personal

| Ctrl | Descripción | Estado |
|---|---|---|
| A.6.1 | Screening | ❌ → **B-01** |
| A.6.2 | Términos y condiciones de empleo | ❌ → **B-01** |
| A.6.3 | Concienciación, formación y capacitación | ❌ → **B-01** |
| A.6.4 | Proceso disciplinario | ❌ → **B-01** |
| A.6.5 | Responsabilidades tras la terminación | ⚠️ Técnico: baja de cuenta → revocación inmediata (CC6.4); formal no |
| A.6.6 | Contratistas y terceros | ⚠️ Sin datos saliendo a terceros; registro formal pendiente → **B-04** (residual) |

### A.7 — Controles físicos

| Ctrl | Descripción | Estado |
|---|---|---|
| A.7.1–7.14 | Perímetros, accesos, limpieza de escritorios, etc. | ⚠️ **N/A en gran parte** — aplicación gestionada en la nube; los controles físicos recaen en Google Cloud. Debe documentarse como aplicabilidad reducida en el SoA |

### A.8 — Controles tecnológicos

| Ctrl | Descripción | Estado | Evidencia |
|---|---|---|---|
| A.8.1 | Dispositivos de punto final | ⚠️ | Sin gestión MDM (BYOD) → **B-06** |
| A.8.2 | Privilegio de acceso | ✅ | Roles + anti auto-promoción |
| A.8.3 | Restricción de acceso a la información | ✅ | §3.1, §3.3 |
| A.8.4 | Acceso al código fuente | ✅ | Repo privado; `.env` excluido |
| A.8.5 | Autenticación segura | ✅ | §3.2 |
| A.8.6 | Capacidad | ⚠️ | Sin límites de cuota definidos |
| A.8.7 | Protección contra malware | ⚠️ | → **B-06** |
| A.8.8 | Gestión de vulnerabilidades técnicas | ✅ | **CI con `npm audit --audit-level=high`** en push/PR (§2.5) |
| A.8.9 | Gestión de configuración | ✅ | Baselines: reglas, cabeceras, CSP |
| A.8.10 | Eliminación de información | ✅ | Borrado condicionado en `storage.rules:45,56` |
| A.8.11 | Enmascareo de datos | ✅ | `sinPassword`, `emailEnmascarado` (§2.3) |
| A.8.12 | Prevención de fugas de datos | ⚠️ | CSP reduce superficie; sin DLP → **B-05** |
| A.8.13 | Copias de seguridad de información | ✅ | Respaldo automático **operativo** (41 fotos versionadas, `dabddc4`) **+ restauración probada byte a byte en CI** (15 dic 2026) → **B-03 cerrada** |
| A.8.14 | Redundancia de procesamiento | ⚠️ | Infraestructura Firebase; sin estrategia documentada (fuera de **B-03**, que cubría datos, no plataforma) |
| A.8.15 | Registro (logging) | ⚠️ | Bitácora + consola; sin centralización → **B-05** |
| A.8.16 | Monitoreo de actividades | ⚠️ | → **B-05** |
| A.8.17 | Sincronización de relojes | ✅ | Servida por infraestructura gestionada |
| A.8.19 | Instalación de software | ✅ | Despliegue por CLI con historial Git |
| A.8.20 | Seguridad de redes | ✅ | HTTPS, HSTS, CSP |
| A.8.21 | Seguridad de servicios de red | ✅ | Firebase gestionado |
| A.8.23 | Filtrado web | ✅ | CSP `frame-ancestors`, `object-src 'none'`, `base-uri 'self'` |
| A.8.24 | Uso de criptografía | ✅ | TLS en tránsito; bcrypt costo 10 en espejo local |
| A.8.25 | Ciclo de vida de desarrollo seguro | ✅ | Lint estricto + **CI en push/PR** + despliegue manual (§2.5) |
| A.8.26 | Requisitos de seguridad de la aplicación | ✅ | Validación de esquema en reglas |
| A.8.27 | Arquitectura segura | ✅ | Default-deny, separación por colección/ruta |
| A.8.28 | Codificación segura | ✅ | Sin `eval`/`innerHTML`; `no-undef: error` |
| A.8.29 | Pruebas de seguridad en desarrollo | ⚠️ | CI valida lint/build/audit; **sin SAST específico ni prueba de penetración** |
| A.8.31 | Separación de entornos | ⚠️ | Producción = hosting Firebase; sin entorno de pruebas aislado |
| A.8.32 | Gestión de cambios | ✅ | **CI en cada push/PR** + historial Git + despliegue manual deliberado (§2.5) |
| A.8.33 | Información de prueba | ⚠️ | Pruebas se hacen sobre datos de producción (**riesgo: B-07**) |
| A.8.34 | Protección durante auditorías | ⚠️ | Sin procedimiento definido |

---

## 6. Brechas identificadas

> **Estado:** 3 de 8 cerradas en esta iteración — **B-02** (CI), **B-04** (terceros,
> parcial) y **B-03** (respaldo: operativo, restauración probada byte a byte en CI y
> RTO/RPO fijados el 15 dic 2026). Quedan 1 alta (**B-01**, organizacional), 1 media
> (**B-05**) y 3 bajas/aceptadas (**B-06**, **B-07**, **B-08**).

### Prioridad ALTA

**B-01 · Ausencia de documentación ISMS** *(organizacional)*
Sin política de seguridad, análisis de riesgos, Statement of Applicability, plan de
respuesta a incidentes ni asignación formal de responsables. Es la condición que
determina que la organización **no pudiera obtener una certificación** ISO 27001 ni
una opinión de auditoría SOC 2 favorable, con independencia de la solidez técnica.
*Referencias:* CC1, CC2, CC3, CC7.3 · A.5.1, A.5.2, A.5.4, A.5.7, A.5.30, A.6.1-6.4
*Acción:* definir alcance, política, riesgos y responsables. Requiere decisión de la dirección.

**B-02 · Sin integración continua** ✅ **CERRADA en esta iteración**
*Era:* existía un único workflow (`.github/workflows/respaldo-fotos.yml`) y **no había
CI** que ejecutara `lint`, `build` y `npm audit` en cada push/PR, de modo que una
regresión o una vulnerabilidad podían llegar a producción sin detección previa.
*Cierre:* nuevo pipeline `.github/workflows/validacion.yml` con `npm ci` → lint →
build → `npm audit --audit-level=high` en push y PR a `main` (§2.5). Validado en local.
*Referencias:* CC8.1 · A.5.21, A.5.24-5.26, A.8.8, A.8.25, A.8.29, A.8.32

### Prioridad MEDIA

**B-03 · Respaldo de fotos sin probar** ✅ **CERRADA el 15 dic 2026**
*Era (detectado el 12 dic 2026):* el workflow `.github/workflows/respaldo-fotos.yml`
(creado el **11 nov 2026**) **nunca había funcionado**: sus dos ejecuciones
programadas (16 nov y 1 dic) fallaron. Tres defectos:

1. **Credenciales ausentes** — sin secretos `FIREBASE_AUTH_EMAIL` /
   `FIREBASE_AUTH_PASSWORD`, la Fase 2 (reglas con `request.auth`) devolvía **403**.
   El script ahora lanza un error accionable que nombra los secretos faltantes.
2. **Las fotos no se commitearían** — `.gitignore` excluía `fotos/` y el workflow
   hace `git add -A`. **Resuelto:** `fotos/` salió de `.gitignore` (decisión del
   usuario: se versionan en este repo).
3. **URLs `http` legadas** caen en `pendientes` sin descargarse (abierto, menor).

*Cierre — tres pasos completados:*
1. **Respaldo operativo** — cuenta dedicada (`respaldo@pansinai.com`) creada en
   Firebase Auth y cargada en los secretos → ejecución manual **#9 en verde
   (12 dic 2026)**: commit `dabddc4` con **41 fotos WebP** (11 vehículos,
   20 órdenes, 749 KB), manifiesto `fotos: 41` e integridad **41/41**
   (firma RIFF/WEBP válida en todos los archivos).
2. **Restauración probada** — ejecución manual **#10 en verde (15 dic 2026)** con
   `--comparar` en CI: **41 fotos vivas coinciden byte a byte** con el respaldo,
   reconstrucción de los 11 documentos en **745 ms**. La prueba negativa está verificada
   en local: con un archivo corrupto sale con código 1 y nombra el archivo.
3. **RTO/RPO fijados** — tabla en **§3.7** (RPO 15 días programados / ≤1 jornada
   con disparo manual; RTO de reconstrucción 745 ms; restauración a producción
   estimada en minutos, aún manual).

*Residual (ya no es brecha, es deuda menor):* **(a)** las URLs `http` legadas siguen
sin descargarse (defecto 3); **(b)** la **subida de vuelta a producción no está
automatizada**, así que el RTO de restauración está estimado y no medido.
*Referencias:* CC7.4, CC9.1 · A.5.29, A.5.30, A.8.13, A.8.14

**B-04 · Terceros sin evaluación** ⚠️ **PARCIALMENTE CERRADA en esta iteración**
*Era:* la placa de los vehículos se enviaba a **`api.qrserver.com`** —servicio externo
sin acuerdo de confidencialidad—, el **único punto en que datos de negocio salían de
la infraestructura controlada**.
*Cierre:* el QR ahora se genera **localmente** en el navegador (`src/utils/qr.js`) y el
dominio fue **eliminado del CSP**, de modo que el navegador lo bloquearía si algo
intentara volver a usarlo (§2.4). La superficie de fuga queda en **cero**.
*Residual:* sigue sin existir un registro formal de proveedores ni acuerdos de
confidencialidad con Firebase/Google Cloud y GitHub (proveedores de madurez
conocida, sin datos operativos de negocio enviados adrede).
*Referencias:* CC9.2 · A.5.7, A.5.14, A.5.19, A.5.23, A.5.31, A.6.6
*Acción:* crear el registro de proveedores y sus acuerdos (ver §7).

**B-05 · Sin monitoreo central ni respuesta a incidentes** *(operacional)*
La bitácora se guarda en la propia base de datos de la aplicación, sin retención
independiente, sin alertas y sin correlación. No hay detección de accesos anómalos.
*Referencias:* CC4, CC7.1-7.3 · A.5.7, A.8.15, A.8.16, A.8.12
*Acción:* exportar logs a un destino externo con retención; definir umbrales de alerta.

### Prioridad BAJA

**B-06 · Superficie de extremos y malware no gestionada** *(aplicabilidad parcial)*
Aplicación web sin MDM ni antivirus gestionable; el control depende del dispositivo
de cada usuario. Debe declararse explícitamente en el SoA con su justificación.
*Referencias:* CC6.8 · A.8.1, A.8.7

**B-07 · Pruebas sobre datos de producción** *(riesgo aceptado temporal)*
Las verificaciones funcionales se ejecutan contra la base de producción por no existir
entorno de staging. *Referencias:* A.8.31, A.8.33
*Acción:* valorar un proyecto Firebase separado para pruebas.

**B-08 · Dependencia de `style-src 'unsafe-inline'`** *(técnico, riesgo bajo)*
Necesaria por el uso intensivo de estilos inline de React. Es la concesión habitual;
no permite ejecución de scripts. Puede eliminarse migrando a CSS-in-JS con nonce, con
costo de desarrollo desproporcionado para el riesgo residual. **Se documenta como
aceptado.**

---

## 7. Plan de acción recomendado

| # | Acción | Cierra | Estado | Esfuerzo | Propietario |
|---|---|---|---|---|---|
| 1 | Añadir workflow de CI: `lint` + `build` + `npm audit --audit-level=high` en push/PR | **B-02** | ✅ Hecho (§2.5) | Bajo | Dirección técnica |
| 2 | Sustituir `api.qrserver.com` por generación local de QR | **B-04** | ✅ Hecho (§2.4) | Medio | Dirección técnica |
| 3 | **Prueba formal de restauración** con el respaldo ya operativo + fijar RTO/RPO; resolver las URLs `http` legadas | **B-03** | ✅ **Cerrada 15 dic 2026**: restauración byte a byte en CI (#10) + RTO/RPO en §3.7; queda el punto de URLs `http` | Bajo | Operaciones |
| 4 | Exportar bitácora y logs a destino externo con retención y alertas | **B-05** | ⬜ Pendiente | Medio | Operaciones |
| 5 | Redactar política de seguridad, análisis de riesgos y SoA | **B-01** | ⬜ Pendiente | Alto | Dirección |
| 6 | Plan de respuesta a incidentes y matriz de clasificación | **B-01** | ⬜ Pendiente | Medio | Dirección |
| 7 | Registro de proveedores y acuerdos de confidencialidad | **B-04** (residual) | ⬜ Pendiente | Medio | Administración |
| 8 | Formación y concienciación en seguridad | **B-01** | Bajo | Recursos Humanos |
| 9 | Declarar aplicabilidad de A.7 y A.6 en el SoA (infraestructura gestionada) | **B-01** | Bajo | Dirección |

---

## 8. Evidencia de verificación de esta iteración

| Verificación | Comando / método | Resultado |
|---|---|---|
| Lint estático (`no-undef: error`) | `npm run lint` | **0/0** ✅ |
| Compilación de producción | `npm run build` | ✅ |
| Vulnerabilidades de dependencias | `npm audit` | **0 vulnerabilities** ✅ |
| Enforcement del CSP | Servidor local con headers de `firebase.json` + inyección de script inline | ✅ **Bloqueado** con violación registrada |
| Operación bajo CSP | Navegación a `/` y `/inicio` | ✅ **0 violaciones CSP orgánicas**, 0 errores de consola |
| Auth bajo CSP | `identitytoolkit.googleapis.com` | ✅ HTTP 200 |
| Firestore bajo CSP | `Listen/channel` | ✅ HTTP 200 |
| Fuentes externas bajo CSP | `fonts.googleapis.com` / `fonts.gstatic.com` | ✅ Cargan |
| **QR sin salir de la red** | `src/utils/qr.js` en navegador | ✅ PNG válido 198×198, 3 patrones de localización, 2 textos → 2 imágenes distintas, 0 errores |
| **Dominio de tercero eliminado** | Búsqueda de `qrserver` en `src/` y `firebase.json` | ✅ Sólo menciones históricas en comentarios/documentación; **no en el CSP ni en código ejecutable** |
| **CI: instalación reproducible** | `npm ci` (169 paquetes) | ✅ Lockfile en sincronía (10 deps + 5 devDeps, 0 discrepancias) |
| **CI: pipeline completo** | `lint` → `build` → `audit --audit-level=high` | ✅ 0/0 · ✅ · **0 vulnerabilities** |
| **Sintaxis del workflow** | `npx js-yaml .github/workflows/validacion.yml` | ✅ Válido, 4 pasos |
| **Respaldo: ejecución en vivo** | `respaldo-fotos` ejecución #9 (12 dic 2026) | ✅ **8/8 pasos en verde**; commit `dabddc4` "Respaldo automático" |
| **Respaldo: volumen descargado** | `.respaldo-manifiesto.json` (ejecución #9) | ✅ 11 vehículos · 20 órdenes · **41 fotos** · 766 412 bytes (antes: 0) |
| **Respaldo: integridad de las imágenes** | Firma `RIFF….WEBP` sobre los 41 archivos de `fotos/` | ✅ **41/41 válidos**; manifiesto consistente con los archivos reales |
| **Respaldo: visibilidad del fallo** | Anotaciones públicas del workflow (API de check-runs) | ✅ Error real legible sin admin (`INVALID_LOGIN_CREDENTIALS` + pista); diagnóstico enmascarado de secretos |
| **Respaldo: restauración en CI** | Ejecución #10 (15 dic 2026) con `verificar-restauracion.mjs --comparar` | ✅ Anotación *"41 fotos reconstruidas en 11 documentos; **41 fotos vivas coinciden byte a byte**; doc. mayor 243 631 bytes; verificación en 745 ms"* |
| **Respaldo: prueba negativa** | Archivo corrupto en local (`scripts/verificar-restauracion.mjs`) | ✅ Detecta *"la firma binaria no corresponde a .webp"* y sale con código 1 |
| **Respaldo: commit automático en vivo** | Ejecución #10 → `621fa07` "Respaldo automático 2026-12-15 03:39 UTC" | ✅ Manifiesto a 11 vehículos · **21 órdenes** · 41 fotos · 766 412 bytes |
| **CI en push** | Workflow *Validación* run #10 (`03f0904`) | ✅ `completed / success` |
| **Zoom de fotos en producción** | DOM de `/admin/vehiculos/C556712` en `tallerpansinaisv.web.app` | ✅ Clic → `scale(2.5)` en el punto pulsado (origin `13.5% 14.1%`) · botón `+` → `scale(4)` · Esc cierra · **0 errores de consola** |
| **Textos cortos en producción** | Placeholder y `<small>` del login tras recargar | ✅ `Nombre y apellido` · `Tal como en tu credencial.` con `text-transform: none` (el texto largo ya no está en el bundle) |
| PII en logs | Búsqueda de emails en `console.*` | ✅ Enmascarados (§2.3) |
| Secretos en el repositorio | Búsqueda en `src/` | ✅ 0 coincidencias |
| Scripts inline / `eval` / `innerHTML` | Búsqueda en `src/` | ✅ 0 coincidencias |

---

*Informe generado como parte del proceso de hardening preventivo. Los controles
técnicos descritos están implementados y verificados; las brechas de la sección 6
requieren decisión y recursos de la organización para su cierre.*
