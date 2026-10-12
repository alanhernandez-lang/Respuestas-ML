// Cliente de Odoo para la planificación automática de refacturas (ver
// docs/odoo-refacturas-envios-automation-plan.md). Usa JSON-RPC (mismo servicio que
// XML-RPC, mismos métodos `common.authenticate`/`object.execute_kw`) en vez de una
// librería de XML-RPC: Odoo expone el mismo API por JSON-RPC en /jsonrpc, y así se
// evita agregar una dependencia nueva solo para esto — ya se probó contra Odoo 18
// Enterprise (tanto el snapshot de prueba tod18.marvelsa.com como producción real
// marvelsa.com) y responde igual que XML-RPC.
//
// Validado a mano antes de automatizar (2026-09/10): búsqueda de la cotización por
// `meli_order_id` (NO por `name` — confirmado con un caso real, pedido
// 2000015405558146, que el `name` "ML <otro número>" puede no coincidir con el
// pedido real de Mercado Libre), subida de adjuntos (PDF o foto) vía `ir.attachment`
// + `message_post` (para que se vea como mensaje del chatter con autor/fecha, no
// como adjunto suelto — confirmado con Alan: "andale asi mero"), y creación de la
// Actividad "Refactura ME" con los datos fiscales en la nota.

let cachedUid = null;
let cachedSaleOrderModelId = null;
let rpcIdCounter = 1;

function requireConfig() {
  const url = process.env.ODOO_URL;
  const db = process.env.ODOO_DB;
  const login = process.env.ODOO_LOGIN;
  const apiKey = process.env.ODOO_API_KEY;
  if (!url || !db || !login || !apiKey) {
    throw new Error('Falta configurar ODOO_URL/ODOO_DB/ODOO_LOGIN/ODOO_API_KEY en .env');
  }
  return { url, db, login, apiKey };
}

async function rpcCall(service, method, args) {
  const { url } = requireConfig();
  const res = await fetch(`${url}/jsonrpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'call',
      params: { service, method, args },
      id: rpcIdCounter++,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Odoo JSON-RPC respondió ${res.status}`);
  const body = await res.json();
  if (body.error) {
    const message = body.error.data?.message || body.error.message || 'Error desconocido de Odoo';
    throw new Error(`Odoo: ${message}`);
  }
  return body.result;
}

async function authenticate() {
  const { db, login, apiKey } = requireConfig();
  const uid = await rpcCall('common', 'authenticate', [db, login, apiKey, {}]);
  if (!uid) throw new Error('Odoo rechazó la autenticación (ODOO_LOGIN/ODOO_API_KEY inválidos, de otro ambiente, o la key expiró)');
  return uid;
}

async function getUid() {
  if (!cachedUid) cachedUid = await authenticate();
  return cachedUid;
}

// Si la uid cacheada quedó inválida (key rotada/expirada a medio vuelo), reintenta
// una sola vez re-autenticando en vez de fallar directo.
async function executeKw(model, method, args, kwargs = {}) {
  const { db, apiKey } = requireConfig();
  const uid = await getUid();
  try {
    return await rpcCall('object', 'execute_kw', [db, uid, apiKey, model, method, args, kwargs]);
  } catch (err) {
    cachedUid = null;
    const freshUid = await getUid();
    return rpcCall('object', 'execute_kw', [db, freshUid, apiKey, model, method, args, kwargs]);
  }
}

async function getSaleOrderModelId() {
  if (cachedSaleOrderModelId) return cachedSaleOrderModelId;
  const rows = await executeKw('ir.model', 'search_read', [[['model', '=', 'sale.order']]], { fields: ['id'], limit: 1 });
  if (!rows.length) throw new Error('No se encontró el modelo sale.order en Odoo');
  cachedSaleOrderModelId = rows[0].id;
  return cachedSaleOrderModelId;
}

async function findSaleOrderByMeliOrderId(meliOrderId) {
  const rows = await executeKw('sale.order', 'search_read', [[['meli_order_id', '=', String(meliOrderId)]]], {
    fields: ['id', 'name', 'partner_id'],
    limit: 1,
  });
  return rows[0] || null;
}

// Salvaguarda (2026-10-10, caso real: Fatimah Carmen Margarita Araneta Cruz,
// pedido 2000008813781685): el campo meli_order_id en Odoo no es 100% confiable
// — algunas cotizaciones viejas (de 2025) tienen ahí un valor equivocado que
// coincidió por error con un pedido real y reciente, y la automatización estuvo
// a punto de escribir los datos de refactura en la cotización vieja equivocada
// en vez de la correcta. Antes de confiar en el match por meli_order_id, se
// compara el nombre del comprador tal como lo tiene Mercado Libre contra el
// partner de la cotización encontrada en Odoo — si no comparten ni una palabra,
// probablemente es la cotización equivocada.
function normalizeNameTokens(name) {
  return (name || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // quita acentos
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((t) => t.length > 2); // ignora "DE", "LA", iniciales sueltas, etc.
}

function buyerNameLooksConsistent(buyerName, partnerName) {
  const buyerTokens = new Set(normalizeNameTokens(buyerName));
  const partnerTokens = normalizeNameTokens(partnerName);
  if (!buyerTokens.size || !partnerTokens.length) return true; // sin suficiente info para comparar, no bloquea
  return partnerTokens.some((t) => buyerTokens.has(t));
}

async function createAttachment({ orderId, filename, base64, mimeType }) {
  return executeKw('ir.attachment', 'create', [{
    name: filename,
    datas: base64,
    res_model: 'sale.order',
    res_id: orderId,
    mimetype: mimeType,
  }]);
}

async function postChatterMessage(orderId, body, attachmentIds) {
  return executeKw('sale.order', 'message_post', [[orderId]], {
    body,
    attachment_ids: attachmentIds,
  });
}

function buildRefacturaNote(datos) {
  const lines = [
    `Razón social: ${datos.razon_social}`,
    `RFC: ${datos.rfc}`,
    `Uso de CFDI: ${datos.uso_cfdi}`,
    `Régimen fiscal: ${datos.regimen_fiscal}`,
    `Código postal: ${datos.codigo_postal}`,
    `Forma de pago: ${datos.forma_pago}`,
  ];
  if (datos.correo) lines.push(`Correo electrónico: ${datos.correo}`);
  return `<p>Datos para refactura (recibidos por chat de Mercado Libre):</p><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`;
}

// Salvaguarda (2026-10-12, caso real: Fatimah Carmen Margarita Araneta Cruz): no
// basta con isAlreadyPlanned en Redis (solo sabe lo que ESTA automatización hizo)
// ni con los patrones de texto en el chat (vendorSentFacturaPdf/
// vendorHandedOffToFacturacion en server.js — frágiles, dependen de que alguien
// haya usado exactamente esa redacción). Esto revisa directo en Odoo, la fuente
// real: si esta cotización YA tuvo alguna vez una Actividad "Refactura ME" —
// abierta o ya marcada como hecha, sin importar si la creó un humano a mano hace
// tiempo o esta misma automatización — no se crea otra. Cubre casos donde la
// refactura ya se resolvió antes de que existiera esta automatización, con una
// redacción de cierre que ningún patrón de texto puede prever de antemano.
async function hasExistingRefacturaActivity(orderId) {
  const openCount = await executeKw('mail.activity', 'search_count', [[
    ['res_model', '=', 'sale.order'],
    ['res_id', '=', orderId],
    ['summary', '=', 'Refactura ME - datos recibidos por chat ML'],
  ]]);
  if (openCount > 0) return true;

  const doneCount = await executeKw('mail.message', 'search_count', [[
    '&', ['res_id', '=', orderId], '&', ['model', '=', 'sale.order'],
    '&', ['body', 'ilike', 'le acaba de asignar la siguiente actividad'], ['body', 'ilike', 'Refactura ME'],
  ]]);
  return doneCount > 0;
}

async function createRefacturaActivity(orderId, datos) {
  const activityTypeId = Number(process.env.ODOO_REFACTURA_ACTIVITY_TYPE_ID);
  const userId = Number(process.env.ODOO_REFACTURA_USER_ID);
  if (!activityTypeId || !userId) {
    throw new Error('Falta configurar ODOO_REFACTURA_ACTIVITY_TYPE_ID/ODOO_REFACTURA_USER_ID en .env');
  }
  const resModelId = await getSaleOrderModelId();
  return executeKw('mail.activity', 'create', [{
    activity_type_id: activityTypeId,
    res_model: 'sale.order',
    res_model_id: resModelId,
    res_id: orderId,
    user_id: userId,
    note: buildRefacturaNote(datos),
    summary: 'Refactura ME - datos recibidos por chat ML',
  }]);
}

// Función de alto nivel: dado el pedido de ML y los datos ya extraídos (ver
// extractRefacturaData en lib/agent.js), sube el/los adjunto(s) de la constancia
// fiscal (si el cliente mandó alguno) como mensaje del chatter, y crea la Actividad
// "Refactura ME". Devuelve { odooOrderId, odooActivityId } para guardar junto con
// la marca de "ya planificado" (ver markPlanned en server.js).
async function planRefactura({ meliOrderId, datos, attachments, buyerName }) {
  const order = await findSaleOrderByMeliOrderId(meliOrderId);
  if (!order) throw new Error(`No se encontró en Odoo la cotización con meli_order_id=${meliOrderId}`);
  const partnerName = Array.isArray(order.partner_id) ? order.partner_id[1] : null;
  if (!buyerNameLooksConsistent(buyerName, partnerName)) {
    throw new Error(`La cotización encontrada por meli_order_id=${meliOrderId} (id ${order.id}, cliente Odoo "${partnerName}") no coincide con el comprador de Mercado Libre ("${buyerName}") — probablemente el meli_order_id está mal en Odoo, se detiene para revisión humana`);
  }
  if (await hasExistingRefacturaActivity(order.id)) {
    throw new Error(`La cotización (id ${order.id}, meli_order_id=${meliOrderId}) ya tiene una Actividad "Refactura ME" registrada en Odoo — no se crea otra`);
  }

  if (attachments && attachments.length) {
    const attachmentIds = [];
    for (const att of attachments) {
      // eslint-disable-next-line no-await-in-loop
      const id = await createAttachment({ orderId: order.id, filename: att.filename, base64: att.base64, mimeType: att.mimeType });
      attachmentIds.push(id);
    }
    await postChatterMessage(order.id, 'Constancia de situación fiscal recibida por chat de Mercado Libre.', attachmentIds);
  }

  const activityId = await createRefacturaActivity(order.id, datos);
  return { odooOrderId: order.id, odooActivityId: activityId };
}

module.exports = {
  findSaleOrderByMeliOrderId,
  planRefactura,
};
