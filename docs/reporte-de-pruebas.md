# Reporte de pruebas y validación del agente (2026-07-31 → 2026-10-23)

Entregable de las tareas de ClickUp
[4. Testing y Validación del Agente](https://app.clickup.com/t/86e2bu6nm) y
[3.3 Validación y Testing del Workflow](https://app.clickup.com/t/86e2bubf5).

## 1. Método

La validación se hizo **en producción, con mensajes reales de Mercado Libre**, no
con un set sintético ni un ambiente de staging aparte. Esto fue posible sin riesgo
para el cliente porque el diseño tiene revisión humana obligatoria: cada borrador
de la IA lo ve una persona del equipo antes de publicarlo
(`POST /api/messages/:packId/publish`). Un borrador incorrecto se detecta, se
corrige o regenera, y el caso se convierte en un bug reportado y corregido en el
código (prompt, reglas o lógica del sync).

Las únicas piezas que envían sin revisión humana (primer contacto de envío
acordado / factura y recordatorios de datos faltantes) usan texto 100% mecánico
(plantilla aprobada o lista exacta de campos faltantes), cada una detrás de un
interruptor por tema para poder apagarlas sin cambiar código
(`AUTOMATION_FIRST_CONTACT_ENABLED` para envío acordado,
`AUTOMATION_FACTURA_FIRST_CONTACT_ENABLED` para factura).

No hay suite de tests automatizados en el repo (`package.json` solo tiene
`start`); la trazabilidad de cada caso probado está en el historial de commits,
un commit por bug con el caso real que lo originó.

## 2. Casos de prueba por categoría

| Categoría | Qué se validó | Resultado |
|---|---|---|
| Factura / refactura | Detección de primera petición de factura, petición de datos fiscales, lectura de constancia de situación fiscal adjunta (PDF/imagen), no repetir datos ya dados, cierre solo cuando se envió el PDF | ✅ |
| Envío acordado ("Acordar con el vendedor") | Etiquetado correcto incluso en pedidos muy recientes, oferta de envío gratis, captura de dirección completa (con código postal obligatorio), recordatorio de datos faltantes, no insistir tras recibirlos | ✅ |
| Envío / tracking | Uso del estatus exacto de envío de ML (`resolveShippingInfo`), FULL vs. no FULL, fecha de venta | ✅ |
| Garantías y reclamos | No repetir "qué falla presenta" si ya se describió, reconocer fotos ya enviadas y compromisos ya hechos, reclamo por faltantes | ✅ |
| Devoluciones / cancelaciones / mediaciones | Distinción entre devolución, cancelación y mediación; mediaciones nunca se auto-responden (`resolveMediation`), 403 de ML al publicar en mediación explicado en la UI | ✅ |
| Especificaciones de producto / aceite | Respuesta con plantillas del banco; diagnóstico técnico con búsqueda de Google y sin relleno | ✅ (sin catálogo estructurado) |
| Mensajes ambiguos / fuera de tema | El recordatorio automático se detiene si el cliente escribe algo sin relación o un humano ya resolvió el caso | ✅ |
| Formatos raros | PDFs adjuntos del cliente (antes se descartaban), jpg/png, historial largo paginado por ML | ✅ |
| Datos inventados por la IA | Red de seguridad contra teléfonos/links inventados (`validateDraftText`) | ✅ |

## 3. Casos de carga y concurrencia

| Caso | Bug encontrado | Corrección |
|---|---|---|
| Dos ciclos de sync encimados | Se perdían borradores | Serialización en `runSync()` / `runSyncInner()` |
| Dos ciclos enviando primer contacto de factura | Mensaje duplicado al cliente | Marca en Redis antes de enviar (`app:automation:first_contact_factura`) |
| Recordatorios factura/envío en paralelo | Recordatorio duplicado | Misma técnica de marca previa en `app:automation:reminded` |
| Pack con envío + factura en el mismo ciclo | Carrera entre ambos flujos | Blindaje del combo envío+factura |
| "Regenerar" mientras corre el sync | El sync pisaba el borrador regenerado | Corrección de condición de carrera (ago-13) |
| Edición de borrador en la UI | Se interrumpía cada 20 s por el refresco | Refresco no pisa el borrador en edición |
| Automatizaciones movidas antes del paso lento del ciclo (sep-28) | El lock de sync (90 s) quedó más corto que el ciclo ya reordenado — dos ciclos se encimaban y se perdían borradores recién generados | Lock elevado a 300 s + `attachDrafts` guarda cada borrador por su cuenta (lee-revisa-escribe por pack) en vez de en un solo bloque al final |
| Planificación de refactura y recordatorio de datos en el mismo ciclo | Carrera entre el recordatorio y la planificación en Odoo sobre el mismo pack | `planOneRefactura` vuelve a sincronizar en vivo dos veces (antes de extraer y antes de actuar) antes de tocar Odoo o mandar el mensaje |

## 4. Fallos de integraciones externas

| Integración | Fallo probado | Manejo |
|---|---|---|
| Gemini | Respuesta vacía ("Gemini no devolvió texto"), bloqueo por seguridad con fotos | Reintento sin fotos, `describeEmptyResult`, timeout con `withTimeout` |
| Gemini | Borrador más largo que el límite de caracteres de ML | `shortenIfOverLimit` |
| Mercado Libre | Historial de mensajes paginado que se cortaba | Traer historial completo |
| Mercado Libre | Conteos desincronizados, paginación de `/messages/unread` | Autocorrección del caché (lotes de 80 por ciclo) |
| Mercado Libre | `packId` numérico en packs descubiertos vía `/orders/search` | Normalización + `GET /api/cron/fix-numeric-pack-ids` |
| Redis | Cuota agotada en Upstash (rompía el login) | Migración a Redis en Coolify (`docs/redis-migration.md`) |
| Hosting | Límite de ancho de banda en Vercel | Reducción de consumo y migración a Coolify |
| Gemini | Tope de gasto mensual de la cuenta (429 `RESOURCE_EXHAUSTED`) — tira error visible en todos los borradores pendientes de regenerar hasta que se reinicia o se sube el tope | Límite de 3 fallas por pregunta/hora (`automationGeminiBlocked`) para las automatizaciones; en borradores manuales el error queda a la vista con botón "Reintentar" |
| Odoo | Datos de `meli_order_id` incorrectos o de una cotización que ya tuvo refactura antes | Salvaguardas en `lib/odoo.js`/`planOneRefactura`: no crear una Refactura ME duplicada si la cotización ya tuvo una |
| Mercado Libre | El estatus "Entregado" que confirma el vendedor a mano en ML (botón "Avisar entrega", fuera de la API pública) no se refleja en ningún campo de `/orders/{id}` ni de `/orders/{id}/shipments` — probado contra un caso real confirmado por video | Sin solución vía API; sigue dependiendo de que el tag "Acordar con el vendedor" se revise a mano hasta definir una alternativa (p. ej. botón propio de "Marcar como entregado") |

## 5. Bugs encontrados y resueltos (resumen)

~40 bugs detectados con casos reales entre el 2026-08-05 y el 2026-09-30, más
~30 commits adicionales de corrección/funcionalidad nueva entre el 2026-09-30 y
el 2026-10-23, todos corregidos y desplegados (salvo el último de la lista,
pendiente de desplegar por el incidente de infraestructura — ver
`docs/arquitectura-y-operacion.md` sección 9). Los más relevantes:

- Borradores que pedían datos que el cliente ya había dado (envío y reclamos).
- Adjuntos que no se enviaban por usar el campo de respuesta equivocado.
- Mediaciones viejas que no pasaban a "Respondido"; reclamos cerrados que quedaban "pendiente".
- Status atorado en "pendiente" cuando el vendedor escribe primero.
- "Acordar con el vendedor" mal etiquetado en pedidos muy recientes.
- Refactura considerada cerrada solo por texto, sin el PDF.
- Recordatorio de refactura que se repetía tras entregar la factura.
- Borrador que daba por "en proceso" un envío sin código postal.
- Condiciones de carrera listadas en la sección 3.
- **(oct) Clasificador de "primera petición de factura" descartaba cualquier
  mensaje que ya trajera datos fiscales o un adjunto** — dejó inalcanzable
  desde el 30 de septiembre el flujo de "pedir solo lo que falta" sin que
  nadie lo notara, hasta un caso real (Javier Martínez) con 2+ horas de
  retraso.
- **(oct) Envío acordado se mandaba sin confirmar que el pedido siguiera en
  "Acordar con el vendedor"** — un pedido ya FULL recibió la plantilla de
  envío gratis y generó un reclamo real; se revirtió a esperar confirmación.
- **(oct) Exclusión de "modificar/corregir factura" en la planificación de
  Odoo, agregada y luego revertida** — resultó ser el mismo proceso que una
  refactura normal, no un caso aparte.
- **(oct) `applyClosedClaimOverride` escondía mensajes nuevos sin relación**
  en cualquier pack con un reclamo/mediación ya cerrado en su historial — 430
  casos reales confirmados en producción (ver sección 4 y
  `docs/arquitectura-y-operacion.md` sección 9). Corregido, pendiente de
  desplegar.

El detalle completo (un commit por caso) está en `git log`.

## 6. Criterios de aceptación

| Criterio | Estado |
|---|---|
| Todas las categorías probadas exitosamente | ✅ Sección 2 |
| Respuestas validadas como apropiadas | ✅ Revisión humana de cada borrador en producción |
| Latencia < 5 s por mensaje | ⚠️ No medida formalmente. La generación del borrador es una llamada a Gemini (`gemini-3.1-flash-lite`); el mensaje entra con el sync, que dispara el navegador cada 2 min (`AUTO_SYNC_MS`), por lo que la latencia de punta a punta la marca el polling, no la IA |
| Cero fallos críticos | ⚠️ Sin fallos críticos **abiertos en código** — el único encontrado en el período (`applyClosedClaimOverride`, sección 5) ya está corregido, pendiente de confirmar en producción por el incidente de infraestructura de la sección 9 de `arquitectura-y-operacion.md` |
| Equipo de atención valida calidad | Uso diario del equipo en producción (contador de respuestas por persona en Bitácora) |
