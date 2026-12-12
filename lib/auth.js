const crypto = require('crypto');

const SESSION_COOKIE = 'ml_session';
// Es una herramienta interna de uso diario: 30 días evita que el equipo tenga que
// volver a iniciar sesión seguido, sin dejar de expirar en algún momento.
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// 2026-11-06: se reemplazó el login de correo+contraseña (hash en Redis, app:users)
// por Google OAuth — a pedido de Alan, para la migración a Coolify nuevo, ya no hace
// falta mantener cuentas a mano ni depender de que ese Redis sobreviva. Cualquier
// cuenta de Google del dominio permitido puede entrar; no hay lista de usuarios por
// separado, Google ya es la fuente de verdad de quién pertenece a la empresa.
const STATE_COOKIE = 'ml_oauth_state';
const STATE_TTL_MS = 10 * 60 * 1000;
const ALLOWED_EMAIL_DOMAIN = 'marvelsa.com';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

// Comparación de secretos en tiempo constante — usarla en vez de `===`/`!==` para
// cualquier secreto compartido (CRON_SECRET, etc.), igual que ya se hacía para la
// firma de los tokens de sesión más abajo. Con `!==`, un atacante puede medir
// cuántos caracteres coincidieron por cuánto tardó la respuesta (timing attack) e
// ir reconstruyendo el secreto byte por byte.
function safeCompare(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  if (bufA.length !== bufB.length) {
    // Igual se hace una comparación de tiempo constante (contra sí mismo) para no
    // devolver una respuesta "instantánea" en el caso de longitud distinta, que
    // también filtraría información.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function sign(data) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET).update(data).digest('base64url');
}

function signedToken(data) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function verifySignedToken(token) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = sign(payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

// La sesión de usuario YA NO es un token stateless firmado (ver historial si hace
// falta el porqué del cambio): es un id aleatorio opaco que server.js guarda en
// Redis (`app:usersession:<id>` → email, con el mismo TTL) para poder revocar una
// sesión puntual (ej. "cerrar sesión en todos lados" o un dispositivo robado) sin
// tener que rotar SESSION_SECRET y desloguear a todo el equipo de un solo golpe.
function generateSessionId() {
  return crypto.randomBytes(32).toString('base64url');
}

// Protege el ida-y-vuelta con Google contra CSRF: el valor que mandamos como
// `state` tiene que regresar exactamente igual en el callback, firmado con el
// mismo SESSION_SECRET (nadie más puede fabricar uno válido) y de vida muy corta.
function createOAuthState() {
  return signedToken({ nonce: crypto.randomBytes(16).toString('hex'), exp: Date.now() + STATE_TTL_MS });
}

function isValidOAuthState(token) {
  return Boolean(verifySignedToken(token));
}

function buildGoogleAuthUrl({ state, redirectUri }) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    // `hd` solo le sugiere a Google qué cuenta mostrar primero — no es una
    // validación real, por eso el dominio se revisa de nuevo del lado del
    // servidor en isAllowedGoogleAccount.
    hd: ALLOWED_EMAIL_DOMAIN,
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// Acorta y redacta el cuerpo de un error externo antes de meterlo en un mensaje de
// Error (que termina en los logs del servidor vía console.error) — por si alguna
// vez incluyera un fragmento de token/código entre comillas, en vez de confiar en
// que Google nunca lo haga.
function safeErrorBody(text) {
  const redacted = String(text || '').replace(/"(?:access_token|refresh_token|client_secret|code)"\s*:\s*"[^"]*"/gi, '"[redactado]"');
  return redacted.length > 300 ? `${redacted.slice(0, 300)}…` : redacted;
}

async function exchangeGoogleCode({ code, redirectUri }) {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) throw new Error(`Google OAuth token ${res.status}: ${safeErrorBody(await res.text())}`);
  return res.json();
}

// Se pide el userinfo al propio servidor de Google con el access_token recién
// canjeado, en vez de decodificar el id_token nosotros mismos — así Google ya
// valida la firma/expiración por su cuenta y nos ahorramos sumar una librería de
// JWT solo para esto (la app evita dependencias nuevas cuando no hacen falta).
async function fetchGoogleUserInfo(accessToken) {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Google userinfo ${res.status}: ${safeErrorBody(await res.text())}`);
  return res.json();
}

function isAllowedGoogleAccount(userInfo) {
  const email = (userInfo?.email || '').toLowerCase();
  return Boolean(userInfo?.email_verified) && email.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`);
}

module.exports = {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  STATE_COOKIE,
  safeCompare,
  generateSessionId,
  createOAuthState,
  isValidOAuthState,
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  fetchGoogleUserInfo,
  isAllowedGoogleAccount,
};
