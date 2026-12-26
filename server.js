// Servidor de WorldAnti: sirve la web e inicia sesión con Steam (OpenID 2.0). Sin dependencias.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const BASE = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const KEY = process.env.STEAM_API_KEY || '';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const STEAM = 'https://steamcommunity.com/openid/login';
const ROOT = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const usedNonces = new Set();

const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const cookie = (v, age) => `wa=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${BASE.startsWith('https') ? '; Secure' : ''}`;

function readSession(req) {
  const m = /(?:^|;\s*)wa=([\w-]+)\.([\w-]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const good = Buffer.from(sign(m[1])), got = Buffer.from(m[2]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url'));
  return s.exp > Date.now() ? s : null;
}

async function verifySteam(q) {
  const id = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(q.get('openid.claimed_id') || '');
  const signed = (q.get('openid.signed') || '').split(',');
  const nonce = q.get('openid.response_nonce');
  if (!id || q.get('openid.mode') !== 'id_res' || q.get('openid.op_endpoint') !== STEAM) return null;
  if (q.get('openid.return_to') !== `${BASE}/auth/steam/return`) return null;
  if (!['claimed_id', 'return_to', 'response_nonce'].every(f => signed.includes(f))) return null;
  if (!nonce || usedNonces.has(nonce)) return null;
  const body = new URLSearchParams(q);
  body.set('openid.mode', 'check_authentication');
  const text = await (await fetch(STEAM, { method: 'POST', body })).text();
  if (!/is_valid\s*:\s*true/.test(text)) return null;
  usedNonces.add(nonce);
  return id[1];
}

async function steamProfile(id) {
  const user = { id, name: `Jugador ${id.slice(-4)}`, avatar: '', url: `https://steamcommunity.com/profiles/${id}`, hours: null };
  if (!KEY) return user;
  const api = async p => (await fetch(`https://api.steampowered.com/${p}`)).json();
  try {
    const p = (await api(`ISteamUser/GetPlayerSummaries/v2/?key=${KEY}&steamids=${id}`)).response.players[0];
    Object.assign(user, { name: p.personaname, avatar: p.avatarfull });
    const g = (await api(`IPlayerService/GetOwnedGames/v1/?key=${KEY}&steamid=${id}&include_played_free_games=1`)).response.games;
    const l4d2 = g && g.find(x => x.appid === 550);
    if (l4d2) user.hours = Math.round(l4d2.playtime_forever / 60);
  } catch (e) { console.error('No se pudo leer el perfil de Steam:', e.message); }
  return user;
}

const go = (res, to, headers = {}) => { res.writeHead(302, { Location: to, ...headers }); res.end(); };

// El video y el audio se envían por partes (necesario en Safari y iPhone)
function sendVideo(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err) { res.writeHead(404); return res.end(); }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    const headers = { 'Content-Type': TYPES[path.extname(file)], 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 };
    if (m) headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    res.writeHead(m ? 206 : 200, headers);
    fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  });
}

// ---- Configuración del servidor de juego (variables de entorno) ----
const GAME_KEY = process.env.GAME_API_KEY || '';            // clave que usan los plugins para hablar con la web
const GAME_ADDR = /^[\w.-]+:\d{2,5}$/.test(process.env.GAME_SERVER_ADDR || '') ? process.env.GAME_SERVER_ADDR : '';
const GAME_PASS = process.env.GAME_SERVER_PASSWORD || '';
const ADMINS = new Set((process.env.ADMIN_STEAMIDS || '').split(',').map(s => s.trim()).filter(Boolean));
const TEST_SIZE = Number(process.env.TEST_SIZE) >= 2 ? Math.max(2, Number(process.env.TEST_SIZE) - Number(process.env.TEST_SIZE) % 2) : 0;
const ACCEPT_MS = (Number(process.env.ACCEPT_SECONDS) || 20) * 1000;
const VOTE_MS = (process.env.VOTE_SECONDS !== undefined && process.env.VOTE_SECONDS !== '' && Number.isFinite(Number(process.env.VOTE_SECONDS)) ? Math.max(0, Number(process.env.VOTE_SECONDS)) : 30) * 1000;   // tiempo para votar el mapa
const REENTREGA_MS = (Number(process.env.REDELIVER_SECONDS) || 120) * 1000;   // si el plugin no confirma (ack) la carga, se reenvia la partida
const WAIT_MS = (Number(process.env.WAIT_MINUTES) || 10) * 60000;
const PLAY_MS = 3 * 3600000;
const BAN_MIN = process.env.BAN_MINUTES === undefined ? 30 : Math.max(0, Number(process.env.BAN_MINUTES) || 0);   // base del baneo (0 = no banear nunca); se multiplica x1, x4, x24, x96 si reincide
const CIERRE_MS = (process.env.CIERRE_SECONDS === undefined ? 20 : Math.max(0, Number(process.env.CIERRE_SECONDS) || 0)) * 1000;   // tras un baneo el plugin termina el juego; si no llega marcador, se cierra la partida
const NOSHOW_MS = (process.env.NOSHOW_SECONDS === undefined ? 120 : Math.max(0, Number(process.env.NOSHOW_SECONDS) || 0)) * 1000;                                      // tiempo mínimo en espera antes de que /game/startban pueda banear a los ausentes
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json');
if (!GAME_KEY) console.warn('Aviso: falta GAME_API_KEY, el servidor de juego no podrá enviar datos.');
if (process.env.GAME_SERVER_ADDR && !GAME_ADDR) console.warn('Aviso: GAME_SERVER_ADDR debe tener el formato ip:puerto.');

// ---- Datos guardados en un archivo JSON (jugadores y partidas) ----
const MODOS = { '4v4': 8, '5v5': 10, '1v1': 2 };
const L4D2 = ['Dead Center', 'The Passing', 'Dark Carnival', 'Swamp Fever', 'Hard Rain', 'The Parish', 'Cold Stream'];          // campañas de Left 4 Dead 2
const L4D1 = ['No Mercy', 'Crash Course', 'Death Toll', 'Dead Air', 'Blood Harvest'];            // campañas de Left 4 Dead 1 (incluidas en L4D2)
const MAPAS = [...L4D2, ...L4D1];
const juegoDe = n => L4D1.includes(n) ? 'L4D1' : 'L4D2';
const barajar = a => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [r[i], r[j]] = [r[j], r[i]]; } return r; };   // Fisher-Yates: todas las combinaciones tienen la misma probabilidad
const CODIGOS = { 'Dead Center': 'c1m1_hotel', 'Dark Carnival': 'c2m1_highway', 'Swamp Fever': 'c3m1_plankcountry', 'Hard Rain': 'c4m1_milltown_a', 'The Parish': 'c5m1_waterfront', 'The Passing': 'c6m1_riverbank', 'Cold Stream': 'c13m1_alpinecreek', 'No Mercy': 'c8m1_apartment', 'Crash Course': 'c9m1_alleys', 'Death Toll': 'c10m1_caves', 'Dead Air': 'c11m1_greenhouse', 'Blood Harvest': 'c12m1_hilltop' };   // campaña -> primer mapa
const nombreModo = v => ((v || '').trim().match(/^[\w-]{1,40}$/) || [''])[0];
// Qué equipo empieza de Supervivientes en la primera ronda: 'a', 'b' o al azar (SURVIVORS_START, por defecto al azar)
const SURV_START = ['a', 'b'].includes((process.env.SURVIVORS_START || '').trim().toLowerCase()) ? process.env.SURVIVORS_START.trim().toLowerCase() : 'random';
const empiezaSurv = () => SURV_START === 'random' ? (Math.random() < 0.5 ? 'a' : 'b') : SURV_START;
const MATCH_CFG = Object.fromEntries(['4v4', '5v5', '1v1'].map(k => {   // MATCH_CONFIG_4V4 / _5V5 / _1V1; si falta, usa MATCH_CONFIG (por defecto zonemod); vacío = no cargar modo
  const propio = process.env['MATCH_CONFIG_' + k.toUpperCase()];
  return [k, nombreModo(propio !== undefined ? propio : process.env.MATCH_CONFIG === undefined ? 'zonemod' : process.env.MATCH_CONFIG)];
}));
const tam = m => TEST_SIZE ? Math.min(MODOS[m], TEST_SIZE) : MODOS[m];
let db = { players: {}, matches: [], bans: {}, next: 1 };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch { /* primera vez */ }
let sucio = false;
const guardar = () => { sucio = true; };
function volcar() {
  if (!sucio) return;
  sucio = false;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE + '.tmp', JSON.stringify(db));
    fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
  } catch (e) { console.error('No se pudo guardar los datos:', e.message); }
}
setInterval(volcar, 2000).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { volcar(); process.exit(0); });

// ---- Estado en memoria: chat, presencia y colas ----
const chat = [], vistos = new Map(), ultimoChat = new Map();
const colas = { '4v4': [], '5v5': [], '1v1': [] };
const ACTIVOS = ['aceptando', 'esperando', 'en_juego'];
const activa = m => ACTIVOS.includes(m.estado);
const jugadoresDe = m => [...m.equipos.a, ...m.equipos.b];
const partidaDe = id => db.matches.find(m => activa(m) && jugadoresDe(m).includes(id));
const enLinea = id => Date.now() - (vistos.get(id) || 0) < 15000;

// ---- Baneos (plugin robocop) ----
const MOTIVOS = { GAME_LEFT: 'abandonar la partida', GAME_AFK: 'inactividad', GAME_READYUP: 'no ponerse listo a tiempo', GAME_NOSHOW: 'no presentarse al servidor' };
const baneo = id => { const b = db.bans[id]; return b && b.hasta > Date.now() ? b : null; };
const hace = ms => { const m = Math.ceil(ms / 60000); return m < 90 ? `${m} min` : `${Math.round(m / 60)} h`; };
function banear(id, motivo) {
  if (!BAN_MIN || ADMINS.has(id) || !db.players[id]) return 0;
  const n = (db.bans[id] && db.bans[id].n || 0), min = BAN_MIN * [1, 4, 24, 96][Math.min(n, 3)];
  db.bans[id] = { hasta: Date.now() + min * 60000, motivo, n: n + 1, nombre: db.players[id].name };
  for (const k in colas) colas[k] = colas[k].filter(x => x !== id);
  guardar();
  return min;
}
function cancelar(m, motivo, reencolar = []) {
  Object.assign(m, { estado: 'cancelada', motivo, fin: Date.now() });
  for (const id of reencolar) if (enLinea(id) && !colas[m.modo].includes(id)) colas[m.modo].push(id);
  guardar();
}

function formar(modo) {
  const n = tam(modo);
  if (colas[modo].length < n) return;
  const ids = colas[modo].splice(0, n).sort((a, b) => db.players[b].mmr - db.players[a].mmr);
  const equipos = { a: [], b: [] };
  ids.forEach((id, i) => equipos[i % 4 === 0 || i % 4 === 3 ? 'a' : 'b'].push(id));   // reparto "serpiente" por MMR
  db.matches.push({
    id: db.next++, modo, mapa: null, estado: 'aceptando', sobrevivientes: empiezaSurv(),
    creada: Date.now(), limite: Date.now() + ACCEPT_MS, equipos, aceptaron: [], vistos: [], capitulos: [], delta: {}
  });
  guardar();
}

const VOTAN = new Set(['4v4', '5v5']);   // modos con votación de mapa
// Votación de mapa: 3 opciones (2 de L4D2 y 1 de L4D1, al azar y en orden al azar); gana la más votada (empate o sin votos: al azar entre las empatadas)
function abrirVotacion(m) {
  if (!VOTAN.has(m.modo)) { m.mapa = MAPAS[Math.random() * MAPAS.length | 0]; return; }   // 1v1: son solo 2, el mapa va al azar sin votación
  const opciones = barajar([...barajar(L4D2).slice(0, 2), ...barajar(L4D1).slice(0, 1)]);
  m.votacion = { opciones, votos: {}, hasta: Date.now() + VOTE_MS };
  if (VOTE_MS === 0) resolverVotacion(m);
}
function resolverVotacion(m) {
  if (!m.votacion || m.mapa) return;
  const cuenta = Object.fromEntries(m.votacion.opciones.map(o => [o, 0]));
  for (const v of Object.values(m.votacion.votos)) if (v in cuenta) cuenta[v]++;
  const max = Math.max(...Object.values(cuenta));
  const empatadas = m.votacion.opciones.filter(o => cuenta[o] === max);
  m.mapa = empatadas[Math.random() * empatadas.length | 0];
  guardar();
}

function limpiar() {
  const ahora = Date.now();
  for (const m in MODOS) colas[m] = colas[m].filter(id => enLinea(id) && !partidaDe(id));
  for (const p of db.matches.filter(activa)) {
    if (p.votacion && !p.mapa && ahora > p.votacion.hasta) resolverVotacion(p);
    if (p.estado === 'aceptando' && ahora > p.limite) {
      cancelar(p, 'Alguien no aceptó a tiempo.', p.aceptaron);
      formar(p.modo);
    } else if (p.estado === 'esperando' && ahora > p.limite) cancelar(p, 'La partida no empezó a tiempo.');
    else if (p.estado === 'en_juego' && ahora > p.limite) cancelar(p, 'Se agotó el tiempo de la partida.');
    if (activa(p) && p.cierre && ahora > p.cierre) cancelar(p, 'La partida terminó antes de registrar un marcador.');
  }
  const fin = db.matches.filter(m => !activa(m));
  if (fin.length > 200) { const sobran = new Set(fin.slice(0, fin.length - 200)); db.matches = db.matches.filter(m => !sobran.has(m)); guardar(); }
}

// MMR tipo Elo: el equipo gana o pierde puntos según el resultado esperado
function finalizar(m, sa, sb) {
  if (!activa(m)) return;
  const prom = ids => ids.reduce((t, id) => t + db.players[id].mmr, 0) / ids.length;
  const esperado = 1 / (1 + 10 ** ((prom(m.equipos.b) - prom(m.equipos.a)) / 400));
  const real = sa > sb ? 1 : sa < sb ? 0 : 0.5;
  const d = Math.round(32 * (real - esperado));
  for (const [lado, signo] of [['a', 1], ['b', -1]]) {
    for (const id of m.equipos[lado]) {
      const j = db.players[id], cambio = Math.max(-j.mmr, d * signo);
      j.mmr += cambio; j.games++;
      if (real !== 0.5) (real === 1) === (lado === 'a') ? j.wins++ : j.losses++;
      m.delta[id] = cambio;
    }
  }
  Object.assign(m, { estado: 'terminada', marcador: { a: sa, b: sb }, resultado: real === 1 ? 'a' : real === 0 ? 'b' : 'empate', fin: Date.now() });
  guardar();
}

// ---- Lo que ve cada jugador ----
const ficha = id => { const j = db.players[id] || { name: 'Jugador', avatar: '', mmr: 1000 }; return { id, name: j.name, avatar: j.avatar, mmr: j.mmr }; };

function vistaPartida(m, yo) {
  const lado = m.equipos.a.includes(yo) ? 'a' : 'b';
  const v = {
    id: m.id, modo: m.modo, mapa: m.mapa || null, estado: m.estado, motivo: m.motivo, marcador: m.marcador, restante: Math.max(0, Math.ceil((m.limite - Date.now()) / 1000)),
    yoAcepte: m.aceptaron.includes(yo), equipo: lado, sobrevivientes: m.sobrevivientes || null,
    a: m.equipos.a.map(id => ({ ...ficha(id), acepto: m.aceptaron.includes(id) })),
    b: m.equipos.b.map(id => ({ ...ficha(id), acepto: m.aceptaron.includes(id) }))
  };
  if (m.votacion) {
    const n = o => Object.values(m.votacion.votos).filter(x => x === o).length;
    v.votacion = {
      opciones: m.votacion.opciones.map(o => ({ mapa: o, votos: n(o), juego: juegoDe(o), codigo: CODIGOS[o] || '' })),
      miVoto: m.votacion.votos[yo] || null,
      cerrada: Boolean(m.mapa),
      restante: Math.max(0, Math.ceil((m.votacion.hasta - Date.now()) / 1000))
    };
  }
  if ((m.estado === 'esperando' && (!m.votacion || m.mapa)) || m.estado === 'en_juego') {   // la conexión se entrega cuando termina la votación del mapa
    v.conectar = GAME_ADDR ? {
      addr: GAME_ADDR,
      url: `steam://connect/${GAME_ADDR}${GAME_PASS ? '/' + encodeURIComponent(GAME_PASS) : ''}`,
      cmd: `connect ${GAME_ADDR}${GAME_PASS ? '; password ' + GAME_PASS : ''}`
    } : { addr: '' };
  }
  if (m.estado === 'terminada') {
    v.delta = m.delta[yo];
    v.resultado = m.resultado === 'empate' ? 'empate' : m.resultado === lado ? 'victoria' : 'derrota';
  }
  return v;
}

function estado(yo) {
  limpiar();
  const j = db.players[yo], ahora = Date.now();
  let m = partidaDe(yo);
  if (!m) for (let i = db.matches.length - 1; i >= 0; i--) {
    const x = db.matches[i];
    if (!activa(x) && jugadoresDe(x).includes(yo) && !x.vistos.includes(yo) && ahora - x.fin < 600000) { m = x; break; }
  }
  const admin = ADMINS.has(yo), b = baneo(yo);
  return {
    yo: { ...ficha(yo), partidas: j.games, victorias: j.wins, derrotas: j.losses, admin },
    online: Object.keys(db.players).filter(enLinea).map(ficha),
    chat,
    colas: Object.fromEntries(Object.keys(MODOS).map(k => [k, colas[k].map(ficha)])),
    tamanos: Object.fromEntries(Object.keys(MODOS).map(k => [k, tam(k)])),
    prueba: TEST_SIZE > 0,
    partida: m ? vistaPartida(m, yo) : null,
    ban: b ? { restante: Math.ceil((b.hasta - ahora) / 1000), motivo: MOTIVOS[b.motivo] || b.motivo } : null,
    bans: admin ? Object.entries(db.bans).filter(([, x]) => x.hasta > ahora).map(([id, x]) => ({ id, nombre: x.nombre, restante: Math.ceil((x.hasta - ahora) / 1000), motivo: MOTIVOS[x.motivo] || x.motivo })) : undefined,
    admin: admin ? db.matches.filter(activa).map(x => ({ id: x.id, modo: x.modo, estado: x.estado, jugadores: jugadoresDe(x).map(id => db.players[id].name) })) : undefined
  };
}

function leerTexto(req, max = 8192) {
  return new Promise((ok, mal) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > max) { req.destroy(); mal(new Error('Demasiado grande')); } });
    req.on('end', () => ok(d));
    req.on('error', mal);
  });
}
const leerJSON = async req => JSON.parse(await leerTexto(req, 2000)) || {};

async function api(req, res, ruta, user) {
  const enviar = (codigo, datos) => {
    res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(datos));
  };
  if (ruta === '/api/me') return enviar(200, { user });
  if (!user) return enviar(401, { error: 'Sin sesión' });
  const id = user.id, nuevo = !db.players[id];
  const j = db.players[id] || (db.players[id] = { mmr: 1000, games: 0, wins: 0, losses: 0 });
  if (nuevo || j.name !== user.name || j.avatar !== user.avatar) { j.name = user.name; j.avatar = user.avatar; guardar(); }
  vistos.set(id, Date.now());

  if (req.method === 'POST') {
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return enviar(415, {});
    const body = await leerJSON(req);
    limpiar();
    if (ruta === '/api/chat') {
      const texto = String(body.texto || '').trim().slice(0, 200);
      if (texto && Date.now() - (ultimoChat.get(id) || 0) > 800) {
        ultimoChat.set(id, Date.now());
        chat.push({ name: j.name, avatar: j.avatar, texto, hora: Date.now() });
        if (chat.length > 60) chat.shift();
      }
    } else if (ruta === '/api/cola') {
      for (const k in MODOS) colas[k] = colas[k].filter(x => x !== id);
      if (Object.hasOwn(MODOS, body.modo) && !partidaDe(id) && !baneo(id)) { colas[body.modo].push(id); formar(body.modo); }
    } else if (ruta === '/api/aceptar') {
      const m = partidaDe(id);
      if (m && m.estado === 'aceptando' && m.id === body.id && !m.aceptaron.includes(id)) {
        m.aceptaron.push(id);
        if (m.aceptaron.length === jugadoresDe(m).length) { Object.assign(m, { estado: 'esperando', limite: Date.now() + WAIT_MS, espera: Date.now() }); abrirVotacion(m); }
        guardar();
      }
    } else if (ruta === '/api/votar') {
      const m = partidaDe(id);
      if (m && m.estado === 'esperando' && m.id === body.id && m.votacion && !m.mapa && m.votacion.opciones.includes(body.mapa) && jugadoresDe(m).includes(id)) {
        m.votacion.votos[id] = body.mapa;
        if (jugadoresDe(m).every(j => m.votacion.votos[j])) resolverVotacion(m);   // votaron todos: se cierra antes
        guardar();
      }
    } else if (ruta === '/api/cerrar') {
      const m = db.matches.find(x => x.id === body.id);
      if (m && !activa(m) && jugadoresDe(m).includes(id) && !m.vistos.includes(id)) { m.vistos.push(id); guardar(); }
    } else if (ruta === '/api/admin') {
      if (!ADMINS.has(id)) return enviar(403, { error: 'Solo administradores' });
      if (body.accion === 'desbanear' && db.bans[body.jugador]) { delete db.bans[body.jugador]; guardar(); return enviar(200, estado(id)); }
      const m = db.matches.find(x => x.id === body.id && activa(x));
      if (m && body.accion === 'cancelar') cancelar(m, 'Cancelada por un administrador.');
      if (m && body.accion === 'resultado') {
        const a = Number(body.a), b = Number(body.b);
        if (Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0 && a < 1e5 && b < 1e5) finalizar(m, a, b);
      }
    } else return enviar(404, {});
  }
  enviar(200, estado(id));
}

// ---- Endpoints para los plugins del servidor de juego (CEDAPug + System2) ----
// El plugin envía formularios: players={json}&apiKey=...  o  rankData=[json]&apiKey=...
const esId = s => typeof s === 'string' && /^\d{17}$/.test(s);
function partidaPorJugadores(ids, estados) {
  return db.matches.find(m => estados.includes(m.estado) && ids.filter(i => jugadoresDe(m).includes(i)).length >= Math.max(1, Math.ceil(jugadoresDe(m).length / 2)));
}

let ultimoModo = '';   // último modo que se pidió cargar (solo en memoria)
async function game(req, res, ruta) {
  const out = (codigo, texto, tipo = 'text/plain; charset=utf-8') => {
    if (!(ruta === 'pending' && texto === '0')) console.log(`[game] ${ruta} -> ${codigo} ${String(texto).slice(0, 60)}`);   // se ve en Render > Logs (nunca incluye claves)
    res.writeHead(codigo, { 'Content-Type': tipo, 'Cache-Control': 'no-store' }); res.end(texto);
  };
  const json = (datos, codigo = 200) => out(codigo, JSON.stringify(datos), 'application/json');
  const limpio = t => String(t).replace(/[{}%\n\r]/g, '').slice(0, 40);   // el chat del juego interpreta {colores} y %
  if (req.method !== 'POST') return out(405, 'Usa POST');
  if (!GAME_KEY) return out(503, 'WorldAnti: falta GAME_API_KEY en la web.');
  const form = new URLSearchParams(await leerTexto(req));
  const dada = Buffer.from(form.get('apiKey') || ''), real = Buffer.from(GAME_KEY);
  if (dada.length !== real.length || !crypto.timingSafeEqual(dada, real)) return out(401, 'WorldAnti: clave incorrecta.');
  limpiar();

  if (ruta === 'cedaping') return out(200, 'WorldAnti: conexion correcta con la web.');

  if (ruta === 'gameregionmap') {                       // empieza la primera ronda: ¿es una partida nuestra?
    let datos; try { datos = JSON.parse(form.get('players')); } catch { return out(200, '0'); }
    const ids = (Array.isArray(datos.players) ? datos.players : []).filter(esId);
    const m = partidaPorJugadores(ids, ['esperando', 'en_juego']);
    if (!m) return out(200, '0');
    if (m.estado === 'esperando') Object.assign(m, { estado: 'en_juego', limite: Date.now() + PLAY_MS, inicio: Date.now() });
    m.mapaReal = String(datos.map || '').slice(0, 60);
    guardar();
    const prom = jugadoresDe(m).reduce((t, i) => t + db.players[i].mmr, 0) / jugadoresDe(m).length;
    return out(200, prom < 1500 ? '1' : prom < 2000 ? '2' : '3');   // el plugin lo muestra como Novice / Intermediate / Expert
  }

  if (ruta === 'rankdata') {                            // marcador de cada capítulo y resultado final
    let datos; try { datos = JSON.parse(form.get('rankData')); } catch { return out(400, 'JSON inválido'); }
    if (!Array.isArray(datos) || datos.length < 3) return out(400, 'Datos incompletos');
    const [info, h1, h2] = datos;
    const eq1 = (h1.players || []).map(p => p.steamId).filter(esId), eq2 = (h2.players || []).map(p => p.steamId).filter(esId);
    const m = partidaPorJugadores([...eq1, ...eq2], ['esperando', 'en_juego']);
    if (!m) return out(200, 'sin partida');
    const cuenta = (lista, lado) => lista.filter(i => m.equipos[lado].includes(i)).length;
    const uno = cuenta(eq1, 'a') + cuenta(eq2, 'b') >= cuenta(eq1, 'b') + cuenta(eq2, 'a');   // ¿el equipo 1 del plugin es nuestro A?
    const [pa, pb] = uno ? [Number(h1.score) || 0, Number(h2.score) || 0] : [Number(h2.score) || 0, Number(h1.score) || 0];
    if (info.isGameEnd) finalizar(m, pa, pb);
    else {
      if (m.estado === 'esperando') Object.assign(m, { estado: 'en_juego', limite: Date.now() + PLAY_MS, inicio: Date.now() });
      m.capitulos.push({ mapa: String(info.map || '').slice(0, 60), a: pa, b: pb });
      m.marcador = { a: m.capitulos.reduce((t, c) => t + c.a, 0), b: m.capitulos.reduce((t, c) => t + c.b, 0) };
      guardar();
    }
    return out(200, 'ok');
  }

  if (ruta === 'pending') {
    limpiar();                             // plugin worldanti_loader: ¿hay una partida lista para cargar modo y mapa?
    const m = db.matches.filter(x => x.estado === 'esperando').sort((a, b) => a.id - b.id)[0];
    const ack = Number(form.get('ack')) || 0;     // el plugin confirma cual fue la ultima partida que cargo
    const confirmada = ack && db.matches.find(x => x.id === ack);
    if (confirmada && !confirmada.cargada) { confirmada.cargada = true; if (MATCH_CFG[confirmada.modo]) ultimoModo = MATCH_CFG[confirmada.modo]; guardar(); }   // recien ahora se da por cargado ese modo
    // se entrega una sola vez (evita bucles de recarga), salvo que el plugin no la confirme en REENTREGA_MS (se reinicio o se perdio)
    if (!m || !CODIGOS[m.mapa] || m.cargada || (m.entregada && Date.now() - m.entregada < REENTREGA_MS)) return out(200, '0');
    m.entregada = Date.now(); guardar();
    const cfg = MATCH_CFG[m.modo], igual = cfg && cfg === ultimoModo ? 1 : 0;   // igual = ya se cargó ese mismo modo antes
    return out(200, `${m.id}|${cfg}|${CODIGOS[m.mapa]}|${igual}|${jugadoresDe(m).length}`);
  }

  if (ruta === 'reserve') {                             // plugin reserve: ¿puede este jugador estar en el servidor?
    let d; try { d = JSON.parse(form.get('data')); } catch { return json({ client: 0, isPlayer: false }); }
    const id = String(d.steamId || ''), cliente = Number(d.client) | 0;
    return json({ client: cliente, isPlayer: esId(id) && (ADMINS.has(id) || db.matches.some(m => activa(m) && jugadoresDe(m).includes(id))) });
  }

  if (ruta === 'team') {                                // plugin worldanti_teams: ¿en qué bando empieza cada jugador? (solo antes de que empiece la partida)
    let d; try { d = JSON.parse(form.get('data')); } catch { return json({ teams: {} }); }
    const teams = {};
    for (const id of (Array.isArray(d && d.players) ? d.players : []).map(String).filter(esId).slice(0, 16)) {
      const m = db.matches.find(x => x.estado === 'esperando' && jugadoresDe(x).includes(id));
      if (!m) { teams[id] = 0; continue; }            // 0 = no tocar (no es de ninguna partida o la partida ya empezó); un administrador que entró por la cola SÍ se asigna
      if (!m.sobrevivientes) { m.sobrevivientes = empiezaSurv(); guardar(); }   // partidas guardadas antes de esta versión
      teams[id] = (m.equipos.a.includes(id) ? 'a' : 'b') === m.sobrevivientes ? 2 : 3;   // 2 = Supervivientes, 3 = Infectados
    }
    return json({ teams });
  }

  if (ruta === 'ban2') {                                // plugin robocop: pide banear a un jugador
    const id = String(form.get('steamId') || ''), motivo = String(form.get('reason') || '');
    const m = db.matches.find(x => (x.estado === 'esperando' || x.estado === 'en_juego') && jugadoresDe(x).includes(id));
    const min = m && esId(id) && Object.hasOwn(MOTIVOS, motivo) ? banear(id, motivo) : 0;
    if (!min) return json({ isBanned: false, message: '' });
    m.cierre = Date.now() + CIERRE_MS;   // robocop termina el juego tras el baneo: si rank no manda un final, se cierra sola
    guardar();
    return json({ isBanned: true, message: `{green}WorldAnti: {default}${limpio(db.players[id].name)} fue baneado ${hace(min * 60000)} por ${MOTIVOS[motivo]}.` });
  }

  if (ruta === 'startban') {                            // plugin robocop: la partida tardó en empezar, banear a los que no llegaron
    let presentes; try { presentes = JSON.parse(form.get('players')); } catch { return out(200, ''); }
    presentes = (Array.isArray(presentes) ? presentes : []).filter(esId);
    const hoy = Date.now();
    const cand = db.matches.filter(m => m.estado === 'esperando' && hoy - (m.espera || m.limite - WAIT_MS) >= NOSHOW_MS)
      .map(m => ({ m, n: presentes.filter(i => jugadoresDe(m).includes(i)).length })).filter(x => x.n > 0).sort((a, b) => b.n - a.n)[0];
    if (!cand) return out(200, '');
    const ausentes = jugadoresDe(cand.m).filter(i => !presentes.includes(i));
    const baneados = ausentes.filter(i => banear(i, 'GAME_NOSHOW')).length;
    cancelar(cand.m, 'Alguien no se presentó al servidor.', jugadoresDe(cand.m).filter(i => presentes.includes(i) || !ausentes.includes(i)));
    return out(200, `{green}WorldAnti: {default}Partida cancelada: ${ausentes.length} jugador(es) no se presentaron${baneados ? ' y fueron baneados' : ''}.`);
  }
  return out(404, 'No disponible');
}

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, BASE);
    if (u.pathname === '/auth/steam') {
      return go(res, `${STEAM}?` + new URLSearchParams({
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'checkid_setup',
        'openid.return_to': `${BASE}/auth/steam/return`,
        'openid.realm': BASE,
        'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
        'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
      }));
    }
    if (u.pathname === '/auth/steam/return') {
      const id = await verifySteam(u.searchParams);
      if (!id) return go(res, '/index.html?error=1');
      const data = Buffer.from(JSON.stringify({ ...(await steamProfile(id)), exp: Date.now() + 864e5 })).toString('base64url');
      return go(res, '/panel.html', { 'Set-Cookie': cookie(`${data}.${sign(data)}`, 86400) });
    }
    if (u.pathname === '/auth/logout') return go(res, '/index.html', { 'Set-Cookie': cookie('', 0) });
    if (u.pathname === '/api/me') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ user: readSession(req) }));
    }
    if (u.pathname.startsWith('/game/')) return game(req, res, u.pathname.slice(6));
    if (u.pathname.startsWith('/api/')) return api(req, res, u.pathname, readSession(req));
    const file = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!file.startsWith(ROOT + path.sep) || !TYPES[path.extname(file)]) { res.writeHead(404); return res.end('No encontrado'); }
    if (path.extname(file) === '.mp4' || path.extname(file) === '.mp3') return sendVideo(req, res, file);
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { 'Content-Type': err ? 'text/plain' : TYPES[path.extname(file)] });
      res.end(err ? 'No encontrado' : data);
    });
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('Error del servidor');
  }
}).listen(PORT, () => console.log(`WorldAnti en ${BASE}`));
