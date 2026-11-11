'use strict';
var MENSAJES = {
  dominio_no_permitido: 'Esta herramienta es solo para personal de Marvelsa. Ingresa con tu correo corporativo.',
  AccessDenied: 'Esta herramienta es solo para personal de Marvelsa. Ingresa con tu correo corporativo.',
  estado_invalido: 'El intento de inicio de sesión expiró o no es válido. Intenta de nuevo.',
  Verification: 'El intento de inicio de sesión expiró o no es válido. Intenta de nuevo.',
  sin_id_token: 'Google no devolvió la información esperada. Intenta de nuevo.',
  no_configurado: 'El login todavía no está configurado en este despliegue.',
  Configuration: 'El login todavía no está configurado en este despliegue.',
  fallo_de_login: 'No se pudo completar el inicio de sesión. Intenta de nuevo.'
};
var codigo = new URLSearchParams(window.location.search).get('error');
if (codigo) {
  var caja = document.getElementById('ml-error');
  caja.textContent = Object.prototype.hasOwnProperty.call(MENSAJES, codigo) ? MENSAJES[codigo] : MENSAJES.fallo_de_login;
  caja.hidden = false;
}
