// Tema de Navidad: solo visual. Agrega un boton a la cabecera que activa/desactiva nieve, luces y detalles festivos.
// No toca el chat, las colas, el login ni nada del servidor. Si algo falla aqui, la pagina sigue igual.
(function () {
  'use strict';
  var CLAVE = 'wa-navidad';
  var html = document.documentElement;
  var boton = null, lienzo = null, ctx = null, copos = [], raf = 0, ultimo = 0;
  var quieto = false;
  try { quieto = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  // Solo existe del 19 al 31 de diciembre (segun la fecha del visitante). Fuera de esas fechas no hay boton y el tema queda apagado.
  var hoy = new Date();
  if (hoy.getMonth() !== 11 || hoy.getDate() < 19) return;

  // La eleccion se guarda con el año: el año que viene empieza apagado otra vez
  var VALOR = 'a' + hoy.getFullYear();
  function leer() { try { return localStorage.getItem(CLAVE) === VALOR; } catch (e) { return false; } }
  function guardar(v) { try { localStorage.setItem(CLAVE, v ? VALOR : '0'); } catch (e) {} }

  // ---- Nieve ----
  function medir() {
    if (!lienzo) return;
    var d = Math.min(window.devicePixelRatio || 1, 2);
    lienzo.width = Math.floor(innerWidth * d);
    lienzo.height = Math.floor(innerHeight * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    var n = Math.min(90, Math.floor(innerWidth / (innerWidth < 600 ? 10 : 16)));
    while (copos.length < n) copos.push(nuevo(true));
    copos.length = n;
  }
  function nuevo(alazar) {
    var r = 1 + Math.random() * 2.6;
    return { x: Math.random() * innerWidth, y: alazar ? Math.random() * innerHeight : -8, r: r,
             v: 18 + r * 14 + Math.random() * 14, f: Math.random() * 6.28, a: 0.35 + Math.random() * 0.5 };
  }
  function dibujar(dt, t) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (var i = 0; i < copos.length; i++) {
      var c = copos[i];
      c.y += c.v * dt;
      c.x += Math.sin(t / 1400 + c.f) * 14 * dt;
      if (c.y > innerHeight + 8) { copos[i] = c = nuevo(false); c.x = Math.random() * innerWidth; }
      if (c.x < -8) c.x = innerWidth + 8; else if (c.x > innerWidth + 8) c.x = -8;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, 6.2832);
      ctx.fillStyle = 'rgba(255,255,255,' + c.a + ')';
      ctx.fill();
    }
  }
  function cuadro(t) {
    raf = 0;
    if (!lienzo || document.hidden) return;
    var dt = Math.min(0.05, (t - (ultimo || t)) / 1000);
    ultimo = t;
    dibujar(dt, t);
    raf = requestAnimationFrame(cuadro);
  }
  function arrancarNieve() {
    if (lienzo) return;
    try {
      lienzo = document.createElement('canvas');
      lienzo.id = 'nieve-navidad';
      lienzo.setAttribute('aria-hidden', 'true');
      document.body.appendChild(lienzo);
      ctx = lienzo.getContext('2d');
      if (!ctx) { pararNieve(); return; }
      medir();
      window.addEventListener('resize', medir);
      if (quieto) dibujar(0, 0); else { ultimo = 0; raf = requestAnimationFrame(cuadro); }
    } catch (e) { pararNieve(); }
  }
  function pararNieve() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener('resize', medir);
    if (lienzo && lienzo.parentNode) lienzo.parentNode.removeChild(lienzo);
    lienzo = ctx = null; copos = [];
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && lienzo && !quieto && !raf) { ultimo = 0; raf = requestAnimationFrame(cuadro); }
  });

  // ---- Activar / desactivar ----
  function poner(v) {
    html.classList.toggle('navidad', v);
    if (boton) { boton.setAttribute('aria-pressed', v ? 'true' : 'false'); boton.title = v ? 'Quitar el tema de Navidad' : 'Activar el tema de Navidad'; }
    if (v && document.body) arrancarNieve(); else pararNieve();
  }

  // La clase se aplica ya mismo (evita un parpadeo al cargar); el boton y la nieve esperan al DOM
  if (leer()) html.classList.add('navidad');

  function iniciar() {
    try {
      var nav = document.querySelector('header nav');
      if (nav) {
        boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'btn btn-navidad';
        boton.textContent = '🎄 Navidad';
        var salir = document.getElementById('salir');
        if (salir && salir.parentNode === nav) nav.insertBefore(boton, salir); else nav.appendChild(boton);
        boton.addEventListener('click', function () {
          var v = !html.classList.contains('navidad');
          guardar(v);
          poner(v);
        });
      }
      poner(html.classList.contains('navidad'));
    } catch (e) { /* el tema es opcional: si falla, la pagina sigue funcionando */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
