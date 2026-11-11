// Aplica el tema guardado ANTES de pintar, para no dar el "flash" del tema
// equivocado (el resto de la lógica del toggle vive en app.js). Separado de
// index.html como archivo externo para que script-src 'self' (sin 'unsafe-inline')
// en la CSP lo deje correr.
(function () {
  var saved = localStorage.getItem('theme');
  if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved);
})();
