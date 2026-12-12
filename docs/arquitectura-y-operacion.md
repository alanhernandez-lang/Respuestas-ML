# Arquitectura y operación (estado real, 2026-10-23)

Este documento describe cómo funciona la app **tal como está hoy en producción**,
no el plan original. Sirve como el entregable de "documentación del workflow" /
"documentación operacional" de las tareas de ClickUp
[3. Desarrollo del Agente Automatizado](https://app.clickup.com/t/86e2bu6j7),
[5. Deployment en Producción](https://app.clickup.com/t/86e2bu6t1) y
[6. Documentación y Capacitación](https://app.clickup.com/t/86e2bu6vh). La guía
para el equipo está en [guia-de-operacion.md](guia-de-operacion.md) y las pruebas
en [reporte-de-pruebas.md](reporte-de-pruebas.md).

## 1. Stack y dónde vive cada cosa

| Pieza | Qué es |
|---|---|
| Backend | Node.js + Express, un solo proceso (`server.js` + `lib/agent.js`, `lib/ml.js`, `lib/auth.js`, `lib/redis.js`) |
| Frontend | HTML/JS estático en `public/` (`app.js`), servido por el mismo Express |
| IA | Google Gemini (`GEMINI_API_KEY`; modelo en `GEMINI_MODEL`, default `gemini-3.1-flash-lite`) |
| Base de datos | Redis nativo en Coolify vía `ioredis` (`REDIS_URL`, ver `docs/redis-migration.md`) — usuarios/sesión, caché de mensajes/packs, bitácora, contador de respuestas, presencia en vivo, estado de automatizaciones |
| Origen de mensajes | Polling a la API de Mercado Libre (no webhook). **Lo dispara el navegador**, ver sección 2 |
| Deploy | Coolify (`sistemas411/ai-apps`, carpeta `mensajes-post-venta-ml`, rama `main`, dominio `mensajes-post-venta-ml.coolify.marvelsa.com`). `render.yaml`/`vercel.json` quedan en el repo como reliquia de deploys anteriores, ya no se usan |
| Orquestación de automatizaciones | Ninguna herramienta externa: corren dentro del mismo ciclo de sync de la app (sección 4) |

## 2. Flujo de un mensaje, end-to-end

1. **Sync** (`runSync()` → `runSyncInner()` en `server.js`, protegido con un lock
   en Redis, `lock:ml:sync`, para que dos syncs no se encimen). **El servidor no tiene un timer
   propio**: el sync se dispara por
   - el navegador de cualquier persona con la app abierta, cada 2 min
     (`AUTO_SYNC_MS = 120000` en `public/app.js` → `POST /api/sync`);
   - el botón **🔄 Sincronizar** (`POST /api/sync`);
   - o una llamada externa a `GET /api/cron/sync?secret=<CRON_SECRET>`.

   En producción hay un cron externo llamando a `/api/cron/sync`, así que el sync
   y las automatizaciones de la sección 4 corren aunque nadie tenga la app
   abierta. Si ese cron se detuviera, solo se sincronizaría mientras alguien
   tenga la app abierta.

   En cada sync: trae mensajes nuevos de la API de Mercado Libre, resuelve nombre
   de cliente/publicación, estado exacto de envío (`resolveShippingInfo`) y si hay
   mediación abierta (`resolveMediation` — si la hay, esa conversación queda
   bloqueada para respuesta normal). Luego corre las automatizaciones de mensajes
   reales y **después** genera los borradores de IA, para que un borrador no quede
   desactualizado frente a un mensaje automático que ya salió.
2. **Borrador con IA** (`generateDraftAnswer` en `lib/agent.js`): Gemini lee la
   conversación completa, las fotos/PDFs adjuntos y los datos exactos de envío, y
   sugiere una respuesta usando las ~15 plantillas aprobadas (`RESPONSE_TEMPLATES`:
   Factura, Acordadas con el comprador, Aceite, Garantías y reclamos, Otros) y las
   15 respuestas más publicadas por el equipo (banco de respuestas, `computeResponseBank`,
   mínimo 3 usos). Salvaguardas: `validateDraftText` (teléfonos/links no aprobados),
   `shortenIfOverLimit` (límite de caracteres de ML), reintento sin fotos si Gemini
   bloquea por seguridad.
3. **Revisión humana** (pestaña Mensajes en la UI): una persona ve el borrador, lo
   puede editar, pedir "Regenerar", o hacer clic en **Publicar**.
4. **Publicación real** (`POST /api/messages/:packId/publish` →
   `publishAnswerInner` en `server.js`): **sí llama a la API de Mercado Libre**
   (`sendPackMessage`) y manda el mensaje real al comprador, con adjuntos si los
   hay. Requiere que un humano lo dispare; la app solo envía por su cuenta los
   mensajes mecánicos de la sección 4.
5. **Registro**: cada envío (manual o automático) queda en la bitácora
   (`appendAnswerLog`) y sube el contador de respuestas de quien lo mandó.

## 3. Mediaciones

Una mediación (disputa formal de ML) **nunca se auto-responde**, sin excepción —
`resolveMediation()` bloquea el chat normal en ese caso y un intento de publicar
devuelve el 403 de ML explicado en la UI. El equipo la ve marcada con estado
"Mediación" y, en ventas que ya tuvieron un caso, la leyenda "Esta venta tuvo un
caso de …".

## 4. Automatizaciones (mensajes sin revisión humana)

Todas corren dentro de `runSyncInner()` (sección 2), usan **solo texto de
plantilla aprobada o la lista exacta de campos faltantes** (nunca redacción libre
de la IA), y están **apagadas por default**. Se agrupan en **tres interruptores**,
uno por tema:

| Variable (`true` = encendido) | Qué prende |
|---|---|
| `AUTOMATION_FIRST_CONTACT_ENABLED` | Primer contacto de envío acordado + recordatorio de datos de envío faltantes |
| `AUTOMATION_FACTURA_FIRST_CONTACT_ENABLED` | Primer contacto de factura + recordatorio de datos de refactura faltantes |
| `AUTOMATION_ODOO_REFACTURA_ENABLED` | Planificar la refactura en Odoo y mandar el aviso de "Procedemos con la facturación" (sección 4.4) |

### 4.1 Primer contacto de envío acordado (`sendFirstContactForAgreedShipping`)

- Pedidos cuyo envío en ML dice "Acordar con el vendedor": manda la plantilla que
  ofrece envío gratis y pide los datos de entrega. Sale aunque el cliente ya haya
  escrito; la decisión la toma `classifyAgreedShippingFirstContact` (Gemini,
  `temperature: 0`).
- Barre órdenes recientes y también pendientes "Acordar con el vendedor" ya
  existentes.
- Estado "ya enviado" en Redis por pack (`markFirstContactHandled`).

### 4.2 Primer contacto de factura (`sendFacturaFirstContact`)

- El cliente pide factura por primera vez (`detectsFirstFacturaRequest`, Gemini,
  `temperature: 0`): manda la plantilla que pide los datos fiscales.
- Solo peticiones simples; si el cliente ya adjuntó su constancia de situación
  fiscal, primero se extraen los datos del adjunto (`extractStructuredData`) en
  vez de pedirlos de nuevo.
- No aplica a pedidos de envío acordado (los cubre 4.1).
- Estado en Redis: `app:automation:first_contact_factura` (se marca **antes** de
  enviar, para que dos syncs encimados no dupliquen el mensaje).

### 4.3 Recordatorio de datos faltantes (`sendAutomationReminders`)

- Si el vendedor ya pidió datos de refactura o de envío acordado (detectado por
  patrones sobre las plantillas aprobadas — `REFACTURA_ASK_PATTERNS` /
  `ENVIO_ACORDADO_ASK_PATTERNS`) y el cliente contestó incompleto, le recuerda
  exactamente lo que falta. "Dirección completa" exige código postal.
- Lee los adjuntos del cliente antes de decidir que falta algo.
- Se detiene cuando el cliente completa los datos, cuando un humano ya contestó /
  dio por resuelto el caso, cuando el cliente escribe algo sin relación, o cuando
  ya se entregó la factura (PDF adjunto).
- Estado en Redis: `app:automation:reminded`, por pregunta del cliente, para no
  insistir con el mismo mensaje.

### 4.4 Refacturas hacia Odoo (`planRefacturasPendientes` / `planOneRefactura`)

Ya implementado y corriendo dentro del mismo ciclo de sync — sin N8N, sin
scheduler externo:

- `lib/odoo.js`: cliente JSON-RPC contra Odoo (`ODOO_URL`/`ODOO_DB`/`ODOO_LOGIN`/
  `ODOO_API_KEY`). Busca la orden de venta por `meli_order_id`
  (`findSaleOrderByMeliOrderId`), sube la constancia como adjunto y la postea en
  el chatter (`createAttachment` + `postChatterMessage`), y crea la actividad
  "Refactura ME" (`createRefacturaActivity`, usa
  `ODOO_REFACTURA_ACTIVITY_TYPE_ID`/`ODOO_REFACTURA_USER_ID`).
- `planRefacturasPendientes()` (`server.js`, corre dentro de `runSyncInner`):
  recorre los packs con `status: 'pendiente'` e `isRefacturaCandidate`, extrae
  los datos fiscales con `extractRefacturaData` (con caché por huella del hilo,
  `extractWithCache`, para no gastar Gemini si nada cambió), y si ya están
  completos llama a `planOneRefactura` → `lib/odoo.js`.
- Antes de actuar, `planOneRefactura` vuelve a sincronizar el pack en vivo DOS
  veces (antes de extraer y justo antes de mandar) para no actuar sobre una
  foto vieja si el cliente escribió algo más mientras tanto.
- Una vez planificado: `markPlanned('refactura', packId, {...})` (Redis) y se le
  manda al cliente la plantilla de aviso (`REFACTURA_PLANNED_CLIENT_TEXT`,
  etiquetada "Automatización (Odoo)" en la Bitácora).
- Límite de 3 fallas de Gemini por pregunta/hora (`automationGeminiBlocked`,
  `AUTOMATION_GEMINI_FAILURES_KEY`) para no insistir en bucle si la extracción
  sigue fallando.

## 5. Endpoints

| Ruta | Auth | Para qué |
|---|---|---|
| `GET /api/auth/google`, `GET /api/auth/google/callback`, `GET /api/auth/logout`, `GET /api/auth/me` | — / sesión | Login con Google OAuth (`@marvelsa.com`) |
| `GET /api/messages` | sesión | Lista de conversaciones con su borrador |
| `POST /api/sync` | sesión | Sync manual / automático desde el navegador |
| `POST /api/messages/:packId/publish` | sesión | Publicar respuesta real en ML |
| `POST /api/messages/:packId/draft`, `POST .../regenerate-draft` | sesión | Guardar edición / regenerar borrador |
| `GET /api/log`, `/api/full-log`, `/api/answer-counts`, `/api/response-bank` | sesión | Bitácora (recortada y completa), contador por persona, banco de respuestas |
| `/api/presence`, `/api/presence/:packId` | sesión | Quién está viendo qué conversación |
| `/api/attachments/:filename` | sesión | Adjuntos |
| `POST /api/admin/regenerate-pending-drafts` | sesión | Botón "Regenerar pendientes" |
| `GET /api/cron/sync` | `CRON_SECRET` | Sync disparado desde fuera (cron-job.org) |
| `GET /api/cron/regenerate-pending-drafts`, `/backfill-history`, `/fix-numeric-pack-ids`, `/recheck-agreed-shipping-labels`, `/backfill-automation-answer-counts` | `CRON_SECRET` o `ADMIN_SECRET` | Mantenimiento puntual (solo estos aceptan `ADMIN_SECRET` como alternativa — ver sección 6) |

Los 3 endpoints `/api/cron/debug-*` (diagnóstico temporal) y los 5 `/api/automation/*`
(integración n8n, ya descartada) que existían hasta el 2026-11-11 se eliminaron por
completo en el hardening de esa fecha — ya no están montados.

## 6. Variables de entorno en producción

| Variable | Para qué |
|---|---|
| `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REFRESH_TOKEN`, `ML_SELLER_ID` | App y cuenta de Mercado Libre |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Generación de borradores / clasificación |
| `REDIS_URL` | Conexión a Redis en Coolify |
| `SESSION_SECRET` | Firma del `state` anti-CSRF del login con Google (la sesión en sí ya no es un token firmado — ver sección 7) |
| `CRON_SECRET` | Autentica `/api/cron/*` sin sesión |
| `ADMIN_SECRET` | Opcional — alternativa a `CRON_SECRET` solo para los endpoints de mantenimiento puntual (no para `/api/cron/sync`), para no compartir el secreto del cron automático con quien dispare algo a mano |
| `AUTOMATION_FIRST_CONTACT_ENABLED`, `AUTOMATION_FACTURA_FIRST_CONTACT_ENABLED`, `AUTOMATION_ODOO_REFACTURA_ENABLED` | Interruptores de la sección 4 (default: apagados) |
| `PORT` | Puerto del servidor |

`KV_REST_API_URL`/`KV_REST_API_TOKEN` (migración única desde Upstash) ya no las usa
el código — `lib/legacyUpstash.js` y el paso de migración en `server.js` se borraron
el 2026-11-11 al confirmarse que la migración llevaba meses completa. Pendiente:
borrar esas dos variables de Coolify (no rompe nada dejarlas, pero ya no hacen nada).

Cambiar una variable requiere redeploy de la app en Coolify.

## 7. Usuarios y sesión

Desde el 2026-11-06 el login es con Google OAuth (`lib/auth.js`) — cualquier
cuenta `@marvelsa.com` puede entrar, sin lista de usuarios aparte (Google ya es
la fuente de verdad de quién pertenece a la empresa). Ya no existe
`scripts/manage-users.js` ni el hash `app:users` en Redis.

La sesión (cookie `ml_session`) es un id aleatorio opaco, no un token firmado:
`server.js` lo guarda en Redis (`app:usersession:<id>` → email, con TTL de 30
días) y lo borra de verdad al cerrar sesión (`/api/auth/logout`). Para forzar
el cierre de sesión de alguien en particular sin esperar a que haga logout, se
puede borrar esa clave directo en Redis.

## 8. Operación básica / troubleshooting

- **Ver si la app está corriendo:** panel de Coolify → proyecto MVS →
  `mensajes-post-venta-ml` (estado "Running", healthcheck, logs de runtime/deploy).
- **Ver actividad reciente:** Bitácora de la app (cada respuesta enviada, manual o
  automática, con quién la mandó).
- **Si dejan de llegar mensajes nuevos:** primero confirmar que el cron externo a
  `/api/cron/sync` esté corriendo (sección 2). Si sí, revisar el token de Mercado Libre: se refresca solo, pero si el refresh
  falla el error aparece en los Runtime Logs de Coolify y en el aviso de sync de
  la UI.
- **Si las automatizaciones no salen:** revisar las tres variables de la sección 4
  y que el sync esté corriendo (sección 2). Errores en logs con prefijo
  `[automation]`.
- **Si Redis falla:** ver `docs/redis-migration.md`.

## 9. Incidentes recientes (octubre 2026)

- **Mudanza de oficina (semana del 19 de octubre):** el servidor de Coolify se
  movió a un nuevo proveedor/VPS. El dominio de la app
  (`mensajes-post-venta-ml.coolify.marvelsa.com`) se quedó apuntando por DNS a
  la IP del servidor viejo — la app estuvo completamente inalcanzable varios
  días (el cron externo a `/api/cron/sync` fallaba en silencio, así que ningún
  mensaje se procesó ni se mandó en ese lapso, pero tampoco se perdió nada: al
  corregir el registro A, el siguiente ciclo de sync procesó de golpe todo lo
  acumulado, sin duplicados, porque cada automatización marca en Redis lo que
  ya hizo antes de actuar).
- **Webhook GitHub → Coolify:** tras la mudanza de oficina el auto-deploy dejó
  de dispararse por un tiempo (historial de deploys en Coolify marcado
  "Manual"). **Corregido** — confirmado en vivo el 2026-11-11: un push a
  `sistemas411/ai-apps` vuelve a disparar un deploy automático en Coolify
  (aparece como "Webhook" en el historial de deploys de la app), sin
  necesidad de entrar a darle "Deploy" a mano.
- **Bug de estatus (`applyClosedClaimOverride`), encontrado el 22 de octubre:**
  cualquier pack que alguna vez tuvo un reclamo/mediación en Mercado Libre se
  marcaba como "respondido" para siempre, sin importar si el cliente escribía
  algo nuevo y sin relación después de que ese reclamo ya se hubiera cerrado.
  Verificado en producción: 430 conversaciones reales escondidas así, algunas
  sin contestar desde marzo de 2026 (ver `server.js`, función
  `applyClosedClaimOverride`, línea ~150). Corregido para solo esconder el
  mensaje pendiente cuando es anterior a la fecha de resolución del reclamo —
  commit `431449d` en el mirror local / `09babf1` en producción — ya desplegado.
