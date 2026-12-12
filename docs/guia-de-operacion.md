# Guía de operación para el equipo (mensajes post-venta ML)

Entregable de la tarea de ClickUp
[6. Documentación y Capacitación](https://app.clickup.com/t/86e2bu6vh). La parte
técnica (stack, flujo, variables de entorno) está en
[arquitectura-y-operacion.md](arquitectura-y-operacion.md); las pruebas, en
[reporte-de-pruebas.md](reporte-de-pruebas.md).

App: `https://mensajes-post-venta-ml.coolify.marvelsa.com` — entrar con tu usuario y
contraseña.

## 1. Las tres pestañas

| Pestaña | Para qué |
|---|---|
| 💬 **Mensajes** | Bandeja de conversaciones de Mercado Libre con el borrador de IA de cada una. Aquí se trabaja el día a día |
| 📋 **Bitácora** | Todo lo que se ha publicado (manual o automático), quién lo mandó, y la gráfica de respuestas por persona (7 / 30 / 90 días / todo / fechas a elegir) |
| 📚 **Banco de respuestas** | Respuestas que el equipo ha publicado varias veces. Sirve de referencia para el equipo y el agente de IA las usa como ejemplo |

## 2. Flujo diario: contestar un mensaje

1. En **Mensajes**, la lista de la izquierda muestra las conversaciones. Los
   estados son:
   - ● **Pendiente**: el cliente escribió y falta contestar.
   - ⚖ **Mediación**: hay un caso formal abierto en ML (ver sección 4).
   - ✓ **Respondido**: ya se contestó.
   El indicador "⏱ lleva X sin responder" dice cuánto tiempo lleva esperando el
   cliente.
2. Abre la conversación. Arriba ves el pedido, la publicación, si es **FULL**
   (ML gestiona el envío), la fecha de venta y el estatus exacto del envío.
3. Abajo está el **borrador de IA**. Léelo contra la conversación:
   - **Publicar**: lo manda de verdad al cliente en Mercado Libre.
   - **Editar** → corriges el texto → **Guardar cambios** → **Publicar**.
   - **Regenerar**: pide otro borrador a la IA.
   - **Copiar**: copia el texto al portapapeles.
   - **📎 Adjuntar archivo**: adjunta PDF / jpg / png (p. ej. la factura).
4. Al publicar, la conversación pasa a **Respondido por <tu nombre>** y queda en
   la Bitácora.

> **Nada sale al cliente sin que alguien presione Publicar**, salvo los mensajes
> automáticos de la sección 5.

### Avisos en el borrador que hay que leer

- ⚠ **"El borrador incluye un teléfono o link que no está en ninguna plantilla
  aprobada"**: la IA pudo haberlo inventado. Verifícalo o quítalo antes de publicar.
- ⚠ **"Parece traer un dato específico de ese pedido (número de guía, folio,
  etc.)"**: la respuesta del banco trae un dato de otro pedido; cámbialo.
- **"El borrador de IA falló para esta conversación"**: presiona **Regenerar** o
  contesta a mano.
- **"👁 <nombre> también está viendo esta conversación"**: otra persona la tiene
  abierta; pónganse de acuerdo para no contestar dos veces.

## 3. Filtros y búsqueda

- **Estado**: Todos / Pendiente / Respondido / Mediación.
- **Categoría**: **Refacturas** (clientes que pidieron factura y aún no la
  reciben) y **Acordados** (pedidos "Acordar con el vendedor" pendientes de
  datos de envío). Se pueden combinar con cualquier estado, p. ej. Respondido +
  Refacturas para auditar casos cerrados. Clic otra vez sobre el chip lo quita.
- **Menú ⋯**: ordenar (más recientes / más urgentes), ⭐ **Marcados** y
  Leídos / No leídos (el "leído" de Mercado Libre).
- **Buscar**: por cliente, producto o **número de pedido**.
- **⭐ Marcar para seguimiento** (tecla `f`): deja la conversación a la mano en
  "Marcados".

## 4. Mediaciones, devoluciones y reclamos

- Una **mediación** (disputa formal de ML) **nunca** se contesta automáticamente y
  ML bloquea el chat normal: si intentas publicar, la app te lo explica. Se
  atienden desde Mercado Libre directamente.
- Las ventas que ya tuvieron un caso muestran la leyenda "Esta venta tuvo un caso
  de …" (devolución, cancelación, mediación) con el detalle de cómo se cerró.

## 5. Mensajes que la app manda sola

Solo textos fijos de plantilla aprobada, nunca redacción libre de la IA. Aparecen
en la Bitácora como cualquier otra respuesta y cuentan en la gráfica.

| Mensaje | Cuándo sale |
|---|---|
| Primer contacto de envío acordado | Pedido nuevo "Acordar con el vendedor": ofrece envío gratis y pide los datos de entrega |
| Primer contacto de factura | El cliente pide factura por primera vez (petición simple): pide los datos fiscales |
| Recordatorio de datos faltantes | Ya se le pidieron datos (factura o envío) y el cliente mandó información incompleta: se le recuerda exactamente lo que falta (p. ej. el código postal) |

El recordatorio se detiene solo cuando el cliente completa los datos, cuando
alguien del equipo ya contestó el caso, o cuando el cliente escribe algo sin
relación. Si ves que conviene detener uno a mano, contesta la conversación
normalmente.

## 6. Plantillas y banco de respuestas

- **Plantillas aprobadas** (~15, por categoría: Factura, Acordadas con el
  comprador, Aceite, Garantías y reclamos, Otros): viven en el código
  (`RESPONSE_TEMPLATES` en `lib/agent.js`). Para agregar o cambiar una, pídelo a
  Sistemas; requiere un deploy.
- **Banco de respuestas**: se llena solo. Las respuestas que el equipo publica 3
  veces o más aparecen ahí, y las 15 más usadas se le pasan a la IA como ejemplo.
  Contestar bien y de forma consistente mejora los borradores futuros.

## 7. Botones de la barra superior

- **🔄 Sincronizar**: trae de inmediato lo nuevo de Mercado Libre. La app se
  sincroniza sola cada pocos minutos, aunque nadie la tenga abierta; "🕒 Última
  sincronización" dice cuándo fue la última.
- **✨ Regenerar pendientes**: vuelve a generar el borrador de todos los
  pendientes (útil después de un cambio de plantillas).
- **⌨ / `?`**: atajos de teclado — `/` buscar, `j`/`k` siguiente/anterior,
  `e` editar, `c` copiar, `f` marcar, `1 2 3` cambiar de pestaña, `Esc` cancelar.
- **🌙**: tema claro / oscuro.

## 8. FAQ y problemas comunes

**No aparecen mensajes nuevos.** Presiona **Sincronizar** y revisa "Última
sincronización". Si no cambia o hay aviso de error, avisa a Sistemas: normalmente
es el token de Mercado Libre (se revisa en los logs de la app en Coolify).

**Publicar marca error 403.** La conversación tiene una mediación abierta; ML no
permite contestar por el chat normal. Atiéndela desde Mercado Libre.

**El borrador pide datos que el cliente ya dio.** Edítalo antes de publicar y
repórtalo a Sistemas con el número de pedido: cada caso así se corrige en las
reglas de la IA.

**El borrador no aparece o dice que falló.** Presiona **Regenerar**. Si sigue
fallando, contesta a mano (Editar → escribir → Publicar).

**Un cliente sigue apareciendo en Refacturas.** Una refactura solo se da por
cerrada cuando se le envió el **PDF** de la factura adjunto (📎 Adjuntar
archivo); el texto solo no basta. **Acordados** muestra todo pedido cuyo envío en
ML dice "Acordar con el vendedor"; combínalo con el estado Pendiente para ver
solo los que falta atender.

**Dos personas contestaron lo mismo.** Revisa el aviso "👁 … también está viendo
esta conversación" antes de publicar.

**Quiero saber quién contestó algo.** Bitácora → busca por cliente o texto.

## 9. Mantenimiento (Sistemas)

- **Estado de la app y logs**: panel de Coolify → proyecto MVS →
  `mensajes-post-venta-ml`.
- **Deploy de cambios**: se suben a `sistemas411/ai-apps`, carpeta
  `mensajes-post-venta-ml/`, rama `main`; Coolify redepliega.
- **Encender/apagar mensajes automáticos** sin tocar código: tres variables de
  entorno en Coolify (`true` = encendido) y redeploy de la app:
  `AUTOMATION_FIRST_CONTACT_ENABLED` (primer contacto + recordatorio de envío
  acordado), `AUTOMATION_FACTURA_FIRST_CONTACT_ENABLED` (primer contacto +
  recordatorio de factura) y `AUTOMATION_ODOO_REFACTURA_ENABLED` (planificar en
  Odoo + avisar al cliente).
- **Usuarios**: no hay alta/baja manual — cualquier cuenta de Google
  `@marvelsa.com` puede entrar (ver sección 7 de
  [arquitectura-y-operacion.md](arquitectura-y-operacion.md)).
- **Datos**: todo el estado (usuarios, caché, bitácora, automatizaciones) vive en
  Redis en Coolify — ver [redis-migration.md](redis-migration.md). La
  conversación en sí siempre se puede volver a traer de Mercado Libre; lo que no
  se recupera de ML es la Bitácora y los usuarios.
- **Recuperación de fallos**: ver sección 8 de
  [arquitectura-y-operacion.md](arquitectura-y-operacion.md).
