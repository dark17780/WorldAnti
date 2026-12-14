// Reloj en segundo plano para panel.js: manda un mensaje cada N milisegundos (N llega en el primer mensaje).
var t = null;
onmessage = function (e) {
  clearInterval(t);
  if (e.data > 0) t = setInterval(function () { postMessage(1); }, e.data);
};
