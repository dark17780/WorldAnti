// Pantalla 2. Con servidor, el chat, las colas y las partidas son reales entre usuarios conectados.
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const MODOS = { '4v4': 'Versus', '5v5': 'Versus', '1v1': 'Duelo' };
const rango = m => m >= 2000 ? 'VETERAN' : m >= 1500 ? 'SOLDIER' : 'NOVICE';
const foto = (j, g = '') => j.avatar ? `<img class="foto ${g}" src="${esc(j.avatar)}" alt="">` : `<span class="foto ${g}">${esc([...j.name][0] || '?')}</span>`;
let demo = false, local, enCurso = false, cuentaFin = 0, votoFin = 0;
const previo = {};

// Solo actualiza si cambió (evita parpadeos)
const poner = (id, html) => { if (previo[id] === html) return false; previo[id] = html; $(id).innerHTML = html; return true; };

// Tarjetas de cola. Para poner imágenes: public/img/4v4.png, 5v5.png y 1v1.png
$('colas').innerHTML = Object.entries(MODOS).map(([m, tipo]) => `
  <article class="modo" data-m="${m}" style="padding:0">
    <div class="arte"><span>${m}</span><img src="img/${m}.png" alt="" onerror="this.remove()"></div>
    <div style="min-width:0">
      <div class="cabeza">
        <div><h3>${m}</h3><small id="s-${m}">${tipo.toUpperCase()}</small><br><small id="n-${m}"></small></div>
        <button type="button" class="unirse" data-m="${m}">Unirse</button>
      </div>
      <div class="huecos" id="h-${m}"></div>
    </div>
  </article>`).join('');

const equipoHTML = (lista, titulo, mostrarAcepto) => `<div><h4>${titulo}</h4>${lista.map(j =>
  `<div class="fila">${foto(j)}<b>${esc(j.name)}</b><small>${j.mmr} MMR</small>${mostrarAcepto ? `<span class="der">${j.acepto ? '✔' : '…'}</span>` : ''}</div>`).join('')}</div>`;

// Datos de cada mapa para la tarjeta "Match activo" (la imagen sale de /img/mapas/<codigo>.jpg; si falta, se ve el color de la campaña)
const MAPA_INFO = { 'Dead Center': ['c1m1_hotel', 'L4D2'], 'The Passing': ['c6m1_riverbank', 'L4D2'], 'Dark Carnival': ['c2m1_highway', 'L4D2'], 'Swamp Fever': ['c3m1_plankcountry', 'L4D2'], 'Hard Rain': ['c4m1_milltown_a', 'L4D2'], 'The Parish': ['c5m1_waterfront', 'L4D2'], 'Cold Stream': ['c13m1_alpinecreek', 'L4D2'], 'No Mercy': ['c8m1_apartment', 'L4D1'], 'Crash Course': ['c9m1_alleys', 'L4D1'], 'Death Toll': ['c10m1_caves', 'L4D1'], 'Dead Air': ['c11m1_greenhouse', 'L4D1'], 'Blood Harvest': ['c12m1_hilltop', 'L4D1'] };
const FORMATO = { '4v4': '4V4 Versus', '5v5': '5V5 Versus', '1v1': '1V1 Duelo' };
let miId = '';
// "Match activo": la partida ya tiene mapa (votación cerrada, o 1v1 sin votación) y los jugadores se conectan o juegan
const esActivo = p => (p.estado === 'esperando' || p.estado === 'en_juego') && !(p.votacion && !p.votacion.cerrada);

function htmlActivo(p) {
  const c = p.conectar || {}, v = p.votacion, info = MAPA_INFO[p.mapa] || ['', 'L4D2'];
  const bando = l => p.sobrevivientes ? `<small>empieza ${p.sobrevivientes === l ? 'Supervivientes' : 'Infectados'}</small>` : '';   // solo la primera ronda: el juego intercambia los bandos
  const fila = j => `<div class="fila${j.id === miId ? ' yo' : ''}">${foto(j)}<b>${esc(j.name)}${j.id === miId ? ' (tú)' : ''}</b><small>${j.mmr}</small></div>`;
  const col = (l, lista) => `<div class="a-col"><h4>${p.equipo === l ? `Tu equipo (${l.toUpperCase()})` : `Equipo ${l.toUpperCase()}`}${bando(l)}</h4>${lista.map(fila).join('')}</div>`;
  const estado = !c.addr ? 'El servidor de juego todavía no está configurado.'
    : p.estado === 'esperando' ? 'El servidor está listo. Conéctate y la partida empieza cuando estén todos.' : 'Partida en curso.';
  const marc = p.marcador ? `<div><dt>Marcador</dt><dd class="marcador">A <b>${p.marcador.a}</b> – <b>${p.marcador.b}</b> B</dd></div>` : '';
  const votos = v ? `<div class="resvoto"><dt>Mapa elegido por votación</dt><dd class="chips">${v.opciones.map(o =>
    `<span class="chip${o.mapa === p.mapa ? ' gana' : ''}">${esc(o.mapa)} <b>${o.votos}</b></span>`).join('')}</dd></div>` : '';
  const pie = c.addr ? `<div class="a-pie conectar"><div class="srv"><small>Servidor</small><code>${esc(c.cmd)}</code></div>
      <div class="btns"><a class="enviar grande enlace" href="${esc(c.url)}">Conectar al servidor</a><button type="button" class="unirse" data-act="copiar" data-cmd="${esc(c.cmd)}">Copiar comando</button></div></div>`
    : '<div class="a-pie"><p class="dim">El servidor de juego todavía no está configurado.</p></div>';
  return `<h2 class="cab-act"><i></i>Match activo · ${p.modo}${p.mapa ? ` · ${esc(p.mapa)}` : ''}</h2>
    <div class="activo"><div class="a-izq"><div class="a-foto${info[1] === 'L4D1' ? ' l4d1' : ''}" data-c="${esc(info[0].split('m')[0])}" style="--img:url('/img/mapas/${esc(info[0] || 'x')}.jpg')"><em>${info[1]}</em><strong>${esc(p.mapa || '')}</strong></div>
      <dl class="a-datos"><div><dt>Formato</dt><dd>${FORMATO[p.modo] || esc(p.modo)}</dd></div><div><dt>Estado</dt><dd>${estado}</dd></div>${marc}${votos}</dl></div>
      <div class="a-der"><div class="a-cols">${col('a', p.a)}${col('b', p.b)}</div>${pie}</div></div>`;
}

function htmlPartida(p) {
  if (esActivo(p)) return htmlActivo(p);
  const cab = `<h2>${p.modo}${p.mapa ? ` · ${esc(p.mapa)}` : ''}</h2>`;
  const bando = l => p.sobrevivientes ? ` <small class="bando">· empieza ${p.sobrevivientes === l ? 'Supervivientes' : 'Infectados'}</small>` : '';   // solo la primera ronda: el juego intercambia los bandos
  const equipos = mostrar => `<div class="equipos">${equipoHTML(p.a, (p.equipo === 'a' ? 'Tu equipo (A)' : 'Equipo A') + bando('a'), mostrar)}${equipoHTML(p.b, (p.equipo === 'b' ? 'Tu equipo (B)' : 'Equipo B') + bando('b'), mostrar)}</div>`;
  if (p.estado === 'aceptando') return `${cab}<p>Partida encontrada. Acepta en <b id="cuenta"></b> s o se cancelará.</p>${equipos(true)}
    ${p.yoAcepte ? '<p class="dim">Esperando a los demás jugadores…</p>' : `<button type="button" class="enviar grande" data-act="aceptar" data-id="${p.id}">Aceptar partida</button>`}`;
  if (p.estado === 'esperando' || p.estado === 'en_juego') {
    const c = p.conectar || {}, v = p.votacion;
    const conectar = v && !v.cerrada ? '<p class="dim">Los datos para conectarte aparecerán cuando termine la votación.</p>' : c.addr ? `<a class="enviar grande enlace" href="${esc(c.url)}">Conectar al servidor</a>
      <button type="button" class="unirse" data-act="copiar" data-cmd="${esc(c.cmd)}">Copiar comando</button><code>${esc(c.cmd)}</code>`
      : '<p class="dim">El servidor de juego todavía no está configurado.</p>';
    const totalVotos = v ? v.opciones.reduce((s, o) => s + o.votos, 0) : 0;
    const votar = v && !v.cerrada ? `<div class="votacion"><div class="vhead"><h3>Vota el mapa</h3><p>Se cierra en <b id="cuenta-voto"></b> s</p></div><div class="votos">${v.opciones.map((o, i) =>
      `<button type="button" class="voto ${o.juego === 'L4D1' ? 'l4d1' : 'l4d2'}${v.miVoto === o.mapa ? ' elegido' : ''}" data-act="votar" data-id="${p.id}" data-mapa="${esc(o.mapa)}" data-c="${esc((o.codigo || '').split('m')[0])}" style="--img:url('/img/mapas/${esc(o.codigo || 'x')}.jpg')">
        <i class="vjuego">${esc(o.juego || 'L4D2')}</i><em class="vnum">0${i + 1}</em>
        <strong>${esc(o.mapa)}</strong><code>${esc(o.codigo || '')}</code>
        <span class="barra"><u style="width:${totalVotos ? Math.round(o.votos / totalVotos * 100) : 0}%"></u></span>
        <span class="vpie"><small>${v.miVoto === o.mapa ? '✓ Tu voto' : 'Votar'}</small><b>${o.votos}</b></span></button>`).join('')}</div></div>`
      : v ? `<div class="resvoto"><p class="dim">Mapa elegido por votación</p><div class="chips">${v.opciones.map(o =>
        `<span class="chip${o.mapa === p.mapa ? ' gana' : ''}">${esc(o.mapa)} <small>${esc(o.juego || 'L4D2')}</small> <b>${o.votos}</b></span>`).join('')}</div></div>` : '';
    const marc = p.marcador ? `<p class="marcador">Marcador A <b>${p.marcador.a}</b> – <b>${p.marcador.b}</b> B</p>` : '';
    return `${cab}<p>${p.estado === 'esperando' ? 'Entra al servidor. La partida empieza cuando estén todos.' : 'Partida en curso.'}</p>${votar}${marc}${equipos(false)}<div class="conectar">${conectar}</div>`;
  }
  if (p.estado === 'terminada') {
    const t = { victoria: 'VICTORIA', derrota: 'DERROTA', empate: 'EMPATE' }[p.resultado];
    const d = p.delta || 0;
    return `${cab}<p class="resultado ${p.resultado}">${t} <span class="mmr-azul">${d > 0 ? '+' : ''}${d} MMR</span></p>
      <p class="marcador">Marcador A <b>${p.marcador.a}</b> – <b>${p.marcador.b}</b> B</p>${equipos(false)}<button type="button" class="unirse" data-act="cerrar" data-id="${p.id}">Cerrar</button>`;
  }
  return `${cab}<p>Partida cancelada. ${esc(p.motivo || '')}</p><button type="button" class="unirse" data-act="cerrar" data-id="${p.id}">Cerrar</button>`;
}


// ---- Sonido y aviso de "partida encontrada" ----
// Los navegadores solo dejan sonar un audio despues de que la persona haga clic o pulse una tecla en la pagina.
// Como para entrar a la cola ya hay que hacer clic, normalmente esta desbloqueado; si se recarga la pagina, se desbloquea con el primer clic.
const SONIDO = { audio: null, activo: true, pendiente: false, aceptando: false };
try { SONIDO.activo = localStorage.getItem('wa-sonido') !== '0'; } catch {}
const TITULO = document.title;
let avisada = null, parpadeo = false;
try { avisada = sessionStorage.getItem('wa-avisada'); } catch {}

function sonidoAudio() {
  if (!SONIDO.audio) { SONIDO.audio = new Audio('audio/partida-encontrada.mp3'); SONIDO.audio.preload = 'auto'; }
  return SONIDO.audio;
}
function sonidoParar() { if (SONIDO.audio) { SONIDO.audio.pause(); SONIDO.audio.currentTime = 0; } }
function sonidoSonar() {
  const a = sonidoAudio();
  sonidoParar();
  const r = a.play();
  if (r && r.catch) r.catch(() => { SONIDO.pendiente = true; $('aviso-sonido').hidden = false; });
}
function sonidoDesbloquear() {
  for (const ev of ['pointerdown', 'keydown']) document.removeEventListener(ev, sonidoDesbloquear, true);
  const a = sonidoAudio();
  a.muted = true;                      // se reproduce en silencio y se pausa: asi el navegador (Safari incluido) lo deja listo para sonar despues
  const r = a.play();
  if (!r || !r.then) { a.muted = false; return; }
  r.then(() => {
    a.pause(); a.currentTime = 0; a.muted = false;
    $('aviso-sonido').hidden = true;
    if (SONIDO.pendiente && SONIDO.aceptando && SONIDO.activo) sonidoSonar();   // la partida sigue esperando que acepte: que suene ahora
    SONIDO.pendiente = false;
  }).catch(() => { a.muted = false; });
}
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, sonidoDesbloquear, true);

$('btn-sonido').onclick = () => {
  SONIDO.activo = !SONIDO.activo;
  try { localStorage.setItem('wa-sonido', SONIDO.activo ? '1' : '0'); } catch {}
  if (!SONIDO.activo) sonidoParar();
  pintarSonido();
};
function pintarSonido() {
  const b = $('btn-sonido');
  b.textContent = SONIDO.activo ? '🔊 Sonido' : '🔇 Sonido';
  b.setAttribute('aria-pressed', SONIDO.activo ? 'true' : 'false');
}
pintarSonido();

// Suena una sola vez por partida (aunque se recargue la pagina) y la pestana parpadea mientras falte aceptar
function avisarPartida(p) {
  const buscando = Boolean(p && p.estado === 'aceptando' && !p.yoAcepte);
  SONIDO.aceptando = buscando;
  if (!buscando) {
    sonidoParar();
    if (parpadeo) { parpadeo = false; document.title = TITULO; }
    return;
  }
  parpadeo = true;
  if (String(p.id) === avisada) return;
  avisada = String(p.id);
  try { sessionStorage.setItem('wa-avisada', avisada); } catch {}
  if (SONIDO.activo) sonidoSonar();
}
let alterna = false;
function parpadear() { if (!parpadeo) return; alterna = !alterna; document.title = alterna ? '¡PARTIDA ENCONTRADA!' : TITULO; }

function pintar(e) {
  const yo = e.yo;
  miId = yo.id || '';
  poner('perfil', `${foto(yo, 'grande')}
    <div><h3>${esc(yo.name)}</h3><span class="rango">${rango(yo.mmr)}</span><br><span class="mmr-azul">${yo.mmr}</span> <small>MMR</small>
    ${yo.id ? `<br><small>SteamID ${esc(yo.id)}</small>` : ''}</div>
    <div class="cifras"><div><b>${yo.partidas ?? 0}</b><small>PARTIDAS</small></div><div><b>${yo.victorias ?? 0}</b><small>VICTORIAS</small></div><div><b>${yo.derrotas ?? 0}</b><small>DERROTAS</small></div>
    ${yo.id ? `<a class="btn" target="_blank" rel="noopener" href="https://steamcommunity.com/profiles/${esc(yo.id)}">Ver perfil</a>` : ''}</div>`);

  const abajo = $('chat').scrollHeight - $('chat').scrollTop - $('chat').clientHeight < 40;
  const cambio = poner('chat', e.chat.map(c => `<div class="fila">${foto(c)}<p><b>${esc(c.name)}:</b> ${esc(c.texto)}</p><time>${new Date(c.hora).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</time></div>`).join('') || '<p class="dim">Todavía no hay mensajes.</p>');
  if (cambio && abajo) $('chat').scrollTop = $('chat').scrollHeight;

  $('total').textContent = `${e.online.length} ${e.online.length === 1 ? 'jugador' : 'jugadores'}`;
  poner('online', e.online.map(j => `<div class="fila">${foto(j)}<b>${esc(j.name)}</b><small>${rango(j.mmr)}</small><span class="der"><span class="mmr-azul">${j.mmr}</span> MMR</span></div>`).join(''));

  $('banner').hidden = !e.prueba;
  if (e.prueba) $('banner').textContent = 'Modo de prueba: las colas se llenan con menos jugadores que en una partida normal.';

  // Partida activa o resultado reciente
  const p = e.partida;
  $('partida').hidden = !p;
  $('partida').classList.toggle('modo-activo', Boolean(p && esActivo(p)));
  $('colas').hidden = Boolean(p && (p.estado === 'esperando' || p.estado === 'en_juego'));   // solo para los jugadores de la partida: el servidor no manda partida a nadie más
  if (p) { poner('partida', htmlPartida(p)); cuentaFin = Date.now() + p.restante * 1000; if (p.votacion) votoFin = Date.now() + p.votacion.restante * 1000; }
  avisarPartida(p);
  const ocupado = Boolean(p && ['aceptando', 'esperando', 'en_juego'].includes(p.estado));

  // Baneo (robocop): no puede entrar a la cola mientras dure
  const ban = e.ban;
  $('ban').hidden = !ban;
  if (ban) $('ban').textContent = `Estás baneado por ${ban.motivo}. Podrás volver a la cola en ${tiempo(ban.restante)}.`;

  const miModo = Object.keys(MODOS).find(m => e.colas[m].some(j => j.id === yo.id));
  for (const m of Object.keys(MODOS)) {
    const total = e.tamanos[m], lista = e.colas[m];
    $('s-' + m).textContent = `${MODOS[m].toUpperCase()} · ${total} JUGADORES`;
    $('n-' + m).textContent = `${lista.length}/${total} en cola`;
    $('h-' + m).style.setProperty('--col', total <= 2 ? 2 : total / 2);
    poner('h-' + m, Array.from({ length: total }, (_, i) => {
      const j = lista[i];
      return j ? `<div class="hueco ${j.id === yo.id ? 'yo' : ''}">${foto(j)}<b>${esc(j.name)}${j.id === yo.id ? ' (tú)' : ''}</b><small>${j.mmr} MMR</small></div>` : '<div class="hueco">Buscando…</div>';
    }).join(''));
    const b = document.querySelector(`.unirse[data-m="${m}"]`);
    b.textContent = miModo === m ? 'Salir de cola' : 'Unirse';
    b.disabled = ocupado || Boolean(ban) || Boolean(miModo && miModo !== m);
  }

  // Panel de administración (solo para los SteamID de ADMIN_STEAMIDS)
  $('btn-admin').hidden = !e.admin;
  if (!e.admin) cerrarAdmin();
  else {
    const n = e.admin.length + (e.bans || []).length;
    $('adm-n').hidden = !n;
    $('adm-n').textContent = n;
  }
  if (e.admin) poner('admin-lista', e.admin.map(x => `<div class="fila admin-fila"><span>#${x.id} · ${x.modo} · ${x.estado}<br><small>${x.jugadores.map(esc).join(', ')}</small></span>
    <span class="der"><input type="number" min="0" aria-label="Puntos A" value="0" data-a="${x.id}"> – <input type="number" min="0" aria-label="Puntos B" value="0" data-b="${x.id}">
    <button type="button" class="unirse" data-adm="resultado" data-id="${x.id}">Aplicar resultado</button>
    <button type="button" class="unirse" data-adm="cancelar" data-id="${x.id}">Cancelar</button></span></div>`).join('') || '<p class="dim">No hay partidas activas.</p>');
  if (e.admin) poner('admin-bans', (e.bans || []).map(x => `<div class="fila admin-fila"><span>${esc(x.nombre || x.id)} · ${esc(x.motivo)}<br><small>Quedan ${tiempo(x.restante)}</small></span>
    <span class="der"><button type="button" class="unirse" data-adm="desbanear" data-jug="${esc(x.id)}">Quitar baneo</button></span></div>`).join('') || '<p class="dim">No hay jugadores baneados.</p>');
}

async function pedir(ruta, datos) {
  if (demo) {
    if (ruta === 'api/chat') local.chat.push({ ...local.yo, texto: datos.texto, hora: Date.now() });
    if (ruta === 'api/cola') for (const m in MODOS) local.colas[m] = m === datos.modo ? [local.yo] : [];
    return pintar(local);
  }
  const r = await fetch(ruta, datos && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
  if (r.status === 401) return location.replace('index.html');
  if (!r.ok) throw new Error(r.status);
  pintar(await r.json());
}

const tiempo = s => s < 90 ? `${s} s` : s < 5400 ? `${Math.ceil(s / 60)} min` : `${Math.round(s / 3600)} h`;
const sinConexion = () => $('aviso').textContent = 'Sin conexión con el servidor. Reintentando…';

$('colas').onclick = ev => {
  const b = ev.target.closest('.unirse');
  if (b) pedir('api/cola', { modo: b.textContent === 'Unirse' ? b.dataset.m : null }).catch(sinConexion);
};
$('partida').onclick = ev => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'copiar') {
    navigator.clipboard.writeText(b.dataset.cmd).then(() => { b.textContent = 'Copiado'; }, () => { b.textContent = 'Copia el texto de abajo'; });
    return;
  }
  const id = Number(b.dataset.id);
  if (b.dataset.act === 'votar') return pedir('api/votar', { id, mapa: b.dataset.mapa }).catch(sinConexion);
  pedir(b.dataset.act === 'aceptar' ? 'api/aceptar' : 'api/cerrar', { id }).catch(sinConexion);
};
// Ventana de administración (botón "Admin" de la cabecera, solo visible para administradores)
let abridor = null;
function cerrarAdmin() {
  if ($('admin').hidden) return;
  $('admin').hidden = true;
  document.body.classList.remove('modal-abierto');
  if (abridor) abridor.focus();
}
$('btn-admin').onclick = () => {
  abridor = $('btn-admin');
  $('admin').hidden = false;
  document.body.classList.add('modal-abierto');
  $('admin-cerrar').focus();
};
$('admin-cerrar').onclick = cerrarAdmin;
$('admin').addEventListener('mousedown', ev => { if (ev.target === $('admin')) cerrarAdmin(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrarAdmin(); });
$('admin').onclick = ev => {
  const b = ev.target.closest('[data-adm]');
  if (!b) return;
  if (b.dataset.adm === 'desbanear') return pedir('api/admin', { accion: 'desbanear', jugador: b.dataset.jug }).catch(sinConexion);
  const id = Number(b.dataset.id), val = k => Number(document.querySelector(`[data-${k}="${id}"]`).value) || 0;
  pedir('api/admin', { accion: b.dataset.adm, id, a: val('a'), b: val('b') }).catch(sinConexion);
};
$('form').onsubmit = ev => {
  ev.preventDefault();
  const texto = $('texto').value.trim();
  if (!texto) return;
  $('texto').value = '';
  pedir('api/chat', { texto }).catch(sinConexion);
};
// Cuenta regresiva de "Aceptar partida"
setInterval(() => {
  const c = $('cuenta'); if (c) c.textContent = Math.max(0, Math.ceil((cuentaFin - Date.now()) / 1000));
  const v = $('cuenta-voto'); if (v) v.textContent = Math.max(0, Math.ceil((votoFin - Date.now()) / 1000));
}, 300);

(async () => {
  try {
    const { user } = await (await fetch('api/me')).json();
    if (!user) return location.replace('index.html');
  } catch {
    demo = true;
    const yo = { id: '', name: 'Invitado', mmr: 1000, partidas: 0, victorias: 0, derrotas: 0 };
    local = { yo, online: [yo], chat: [], colas: { '4v4': [], '5v5': [], '1v1': [] }, tamanos: { '4v4': 8, '5v5': 10, '1v1': 2 }, partida: null, prueba: false };
    $('salir').href = 'index.html';
    $('aviso').textContent = 'Modo demostración: el chat y la cola solo se ven en este equipo.';
    return pintar(local);
  }
  const ciclo = async () => {
    if (enCurso) return;
    enCurso = true;
    try { await pedir('api/estado'); $('aviso').textContent = ''; } catch { sinConexion(); }
    enCurso = false;
  };
  ciclo();
  // El reloj vive en un Worker: los navegadores recortan los temporizadores de una pestana en segundo plano
  // (a una vez por minuto tras unos minutos), y asi la partida encontrada se vería tarde. Los Workers normalmente no se recortan.
  let tic = 0;
  const alTic = () => { tic++; if (tic % 2 === 0) ciclo(); parpadear(); };
  try { const w = new Worker('js/tick.js'); w.onmessage = alTic; w.onerror = () => { w.terminate(); setInterval(alTic, 1000); }; w.postMessage(1000); }
  catch { setInterval(alTic, 1000); }
})();
