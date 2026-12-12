# Mensajes ML - Agrobolder

Mini aplicación local para ver los mensajes post-venta que los clientes mandan por
Mercado Libre: cliente, fecha, publicación relacionada, la pregunta y la respuesta
(si ya se contestó).

## Uso

```bash
npm install   # solo la primera vez
npm start
```

Abre http://localhost:3000 en el navegador. Mientras la app esté abierta en algún
navegador, se sincroniza sola con Mercado Libre cada 2 minutos (`AUTO_SYNC_MS` en
`public/app.js`); el servidor no tiene un timer propio — desde fuera se puede
disparar con `GET /api/cron/sync?secret=<CRON_SECRET>`. El botón **Sincronizar** sigue
disponible para forzar una actualización inmediata. Las sincronizaciones son
rápidas porque el nombre del cliente y la publicación quedan guardados en caché
(`data/messages-cache.json`).

Puedes buscar por cliente/producto y filtrar por estado (Pendiente/Respondido) con
los controles de arriba. Haz clic en una fila para ver la conversación completa.

## Agente de borradores (IA)

En la pestaña **"Borradores IA"** se muestra, para cada pregunta pendiente, una
respuesta sugerida generada por Google Gemini a partir del historial de la
conversación — incluyendo las fotos que haya mandado el cliente (el agente las
descarga de Mercado Libre y las analiza, hasta las últimas 4 más recientes por
borrador). Puedes editar el borrador, pedir otra sugerencia con "Regenerar", o
hacer clic en **"Publicar ↗"** para mandarlo de verdad a Mercado Libre — el botón
llama directo a la API de ML, no es una simulación. El agente nunca publica por su
cuenta: siempre requiere que una persona del equipo lo dispare (con la única
excepción del recordatorio mecánico de datos faltantes, ver
`docs/arquitectura-y-operacion.md`).

Para activarlo, agrega tu API key de Google AI Studio en `.env`:

```
GEMINI_API_KEY=tu_api_key
GEMINI_MODEL=gemini-3.1-flash-lite   # opcional, puedes cambiar el modelo
```

Si dejas `GEMINI_API_KEY` vacío, el resto de la app (sync y visor de mensajes)
sigue funcionando normal; simplemente no se generan borradores.

## Seguridad de las credenciales

El archivo `.env` contiene las credenciales de tu app de Mercado Libre
(`ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REFRESH_TOKEN`). **Nunca subas este
archivo ni `data/token-store.json` a un repositorio o los compartas** — ya están
excluidos en `.gitignore`.

Mercado Libre rota el `refresh_token` cada vez que se usa. La app guarda
automáticamente el token más reciente en `data/token-store.json`, así que no hay
que tocar el `.env` manualmente después de la primera vez.

⚠️ El archivo JSON del workflow de n8n que compartiste (`Mensajes Vendedor ML -
Agrobolder (2).json`) tenía el `client_secret` y el `refresh_token` reales a la
vista. Ese `refresh_token` específico ya quedó invalidado (se usó para probar esta
app), pero evita compartir ese archivo tal cual con nadie más.
