# WorldAnti

Matchmaking competitivo para **Left 4 Dead 2** (proyecto universitario). Los jugadores inician sesión con Steam, entran a una cola (1v1, 4v4 o 5v5), aceptan la partida, votan el mapa y se conectan a un servidor de L4D2 que carga solo el modo y el mapa. Los resultados se guardan y calculan un MMR tipo Elo.

Este README tiene dos partes:

1. **La página web** (Node.js, sin dependencias): qué hace, cómo instalarla y qué variables usa.
2. **El servidor de juego** (SourceMod): qué extensiones y plugins hacen falta, cómo se instalan y cómo trabajan juntos.

---

## Qué incluye

**La página**
- Inicio de sesión con Steam (nombre, foto y horas de L4D2 si el perfil es público).
- Chat global y lista de conectados.
- Colas 4v4, 5v5 y 1v1. Al llenarse se crea la partida: 20 s para aceptar, con sonido de aviso.
- Sorteo de bandos: la web decide qué equipo empieza de Supervivientes y cuál de Infectados en la primera ronda, y lo muestra en la partida.
- Votación de mapa entre 3 al azar (solo 4v4 y 5v5; en 1v1 el mapa sale al azar). Los datos de conexión aparecen cuando cierra la votación.
- MMR tipo Elo (empieza en 1000, K = 32) e insignia de rango.
- Baneos que pide `robocop`: el jugador baneado no puede entrar a la cola y ve un aviso con el tiempo que le queda.
- Botón **Admin** (solo administradores): partidas activas (aplicar resultado, cancelar) y baneos activos (quitar baneo).
- Tema de Navidad opcional, solo visible del 19 al 31 de diciembre.

**El servidor de juego**
- Plugins de CEDAPug (`detect`, `rank`, `robocop`, `restarter`) apuntados a tu web en vez de a cedapug.com.
- Tres plugins propios: `reserve` (versión modificada), `worldanti_loader` (carga el modo y el mapa) y `worldanti_teams` (pone a cada jugador en su bando en la primera ronda).

---

## Contenido del zip

```
README.md                 esta guía
server.js                 servidor web (login con Steam, colas, partidas, MMR, endpoints /game/*)
package.json              solo define "npm start"; no tiene dependencias
.env.example              lista de variables de entorno (referencia para Render)
iniciar.ejemplo.bat       plantilla para arrancar en tu PC con tus claves
.gitignore                evita subir .env, iniciar.bat, node_modules y data
public/                   lo que ve el navegador
  index.html, panel.html  pantalla 1 (portada) y pantalla 2 (panel)
  css/, js/               estilos y lógica (js/tick.js es el reloj del panel)
  fonts/                  Anton, Teko y Barlow (incluidas; no dependen de Google)
  img/                    1v1.png, 4v4.png, 5v5.png de las tarjetas de cola
  audio/                  partida-encontrada.mp3 (sonido de aviso)
  video/                  fondo.mp4 (video de la portada)
gameserver/               todo lo del servidor de L4D2
  plugins/                .smx listos para subir (detect, rank, robocop, restarter)
  cedapug_settings.txt    plantilla de la clave y la URL de tu web
  fuentes/worldanti/      código de reserve, worldanti_loader y worldanti_teams (hay que compilarlos)
  fuentes/include/        librerías para compilar (ya corregidas)
  fuentes/cedapug-original/  código fuente de los plugins de CEDAPug + licencia
  COMPILAR.txt            cómo compilar reserve y loader en Windows
```

**Video de fondo:** `public/video/fondo.mp4` es el video de la portada (MP4 H.264, unos 10 a 20 s, menos de 10 MB). Si lo cambias, usa ese mismo nombre. Sin él la portada se ve sin video.

---

# PARTE 1: La página web

## Requisitos
- **Node.js 18 o superior** (solo para probar en tu PC; Render ya lo trae).
- Una **clave de la API de Steam**: https://steamcommunity.com/dev/apikey
- Una cuenta de **GitHub** y otra de **Render** para publicarla.

## Opción A: probar en tu PC
1. Copia `iniciar.ejemplo.bat` como `iniciar.bat`, rellena tus datos y haz doble clic. O, en una terminal con las variables ya definidas: `npm start`.
2. Abre http://localhost:3000
3. El servidor **no lee** el archivo `.env`: las variables tienen que estar definidas en la terminal o en `iniciar.bat`.

Una web en tu PC no la ve el servidor de juego, así que los plugins no podrán hablar con ella. Para probar con el servidor real, publícala (Opción B).

## Opción B: publicarla en Render (la usada en el proyecto)
1. **Sube la carpeta a un repositorio de GitHub.** Antes de subir, revisa con `git status` que **no aparezcan** `.env`, `iniciar.bat`, `node_modules` ni `data`. Después:
   ```
   git add .
   git commit -m "WorldAnti"
   git push
   ```
2. En Render: **New → Web Service**, elige el repositorio. Runtime **Node**, Build `npm install`, Start `npm start`.
3. En **Environment** agrega las variables de la tabla de abajo. Las obligatorias son las seis primeras.
4. Cuando el deploy diga **Live**, abre la web. En **Logs** debe salir `WorldAnti en https://...`.
5. Para actualizar: `git push`. Render vuelve a desplegar solo. Después recarga el navegador con Ctrl + F5.

El plan gratis de Render **duerme la web** tras un rato sin visitas y la primera carga tarda. Abre la página unos 5 minutos antes de jugar o presentar.

## Variables de entorno

| Variable | ¿Obligatoria? | Para qué | Por defecto |
|---|---|---|---|
| `STEAM_API_KEY` | Sí | Nombre y foto de Steam. Sin ella el login funciona pero sin nombre ni foto | vacía |
| `BASE_URL` | Sí | Dirección pública de la web, sin barra final | usa la de Render o `localhost` |
| `SESSION_SECRET` | Sí | Texto largo y aleatorio que firma las sesiones. Sin él se cierran todas las sesiones al reiniciar | aleatorio en cada arranque |
| `GAME_API_KEY` | Sí | Clave compartida con el servidor de juego. Sin ella los endpoints `/game/*` responden 503 | vacía |
| `GAME_SERVER_ADDR` | Sí | `ip:puerto` del servidor de L4D2 | vacía |
| `ADMIN_STEAMIDS` | Sí | SteamID de 17 dígitos de los administradores, separados por comas | vacía |
| `GAME_SERVER_PASSWORD` | No | Contraseña del servidor, si la tiene | vacía |
| `MATCH_CONFIG` | No | Modo que carga el loader (carpeta del modo, lo que escribes tras `!match`) | `zonemod` |
| `MATCH_CONFIG_4V4`, `_5V5`, `_1V1` | No | Un modo distinto por cola. Vacío = solo cambia el mapa | usa `MATCH_CONFIG` |
| `SURVIVORS_START` | No | Qué equipo empieza de Supervivientes en la primera ronda: `a`, `b` o vacío = al azar | al azar |
| `VOTE_SECONDS` | No | Duración de la votación de mapa. `0` = mapa al azar sin votar | 30 |
| `ACCEPT_SECONDS` | No | Tiempo para aceptar la partida | 20 |
| `WAIT_MINUTES` | No | Minutos de espera para que empiece la partida antes de cancelarla | 10 |
| `BAN_MINUTES` | No | Minutos base del baneo (sube ×4, ×24, ×96 si reincide). `0` = nunca banear | 30 |
| `NOSHOW_SECONDS` | No | Espera mínima antes de banear a quien no llegó al servidor | 120 |
| `CIERRE_SECONDS` | No | Segundos que espera tras un baneo antes de cancelar una partida sin marcador | 20 |
| `REDELIVER_SECONDS` | No | Si el loader no confirma una partida en este tiempo, se la vuelve a enviar | 120 |
| `DATA_FILE` | No | Dónde guarda jugadores, partidas y baneos | `data/db.json` |
| `TEST_SIZE` | Solo pruebas | `2` = las colas se llenan con 2 jugadores | desactivado |
| `PORT` | No | Puerto local | 3000 |

Los administradores de `ADMIN_STEAMIDS` **nunca son baneados**.

## Limitaciones de la página
- **Los datos no son permanentes en Render gratis.** Jugadores, MMR, partidas y baneos se guardan en `data/db.json`, y ese archivo se pierde al redesplegar o reiniciar. Para que duren haría falta una base de datos externa.
- Un solo servidor de juego (`GAME_SERVER_ADDR`).
- No hay tabla de clasificación ni historial de partidas todavía.

## Endpoints que usan los plugins

Todos son `POST` a `https://TU-WEB/game/<ruta>` y llevan `apiKey`. Con una clave incorrecta responden 401.

| Ruta | La llama | Qué hace la web |
|---|---|---|
| `cedaping` | `detect` (`sm_cedaping`) | Responde "conexión correcta". Sirve para probar la clave y la URL |
| `gameregionmap` | `detect` | Empieza la partida: busca la partida "esperando" de esos jugadores, la pasa a "en juego" y devuelve el nivel (1, 2 o 3) |
| `rankdata` | `rank` | Recibe los puntos de cada capítulo y el resultado final; calcula el MMR |
| `reserve` | `reserve` | Responde si ese jugador está en una partida activa o es administrador |
| `ban2` | `robocop` | Banea al jugador, bloquea su cola y programa el cierre de la partida |
| `startban` | `robocop` | La partida tardó en empezar: banea a quien no llegó y la cancela |
| `pending` | `worldanti_loader` | Entrega la partida lista (modo y mapa) y recibe la confirmación |
| `team` | `worldanti_teams` | Dice en qué bando (2 = Supervivientes, 3 = Infectados, 0 = no tocar) empieza cada jugador. Solo responde mientras la partida está "esperando" |

Cada llamada aparece en **Logs** de Render con el formato `[game] <ruta> -> <código>`. `restarter` no usa la web.

## Seguridad
- **Nunca** subas a GitHub `.env`, `iniciar.bat` ni tus claves. Van solo en las variables de Render y en `cedapug_settings.txt` del servidor.
- Si una clave salió en una captura o chat, cámbiala: `STEAM_API_KEY`, `GAME_API_KEY` y `SESSION_SECRET`. Actualiza Render y `cedapug_settings.txt`.

---

# PARTE 2: Servidor de juego

## Qué necesita tu servidor de L4D2

Lo que **no** viene en este zip y debe estar instalado:

| Componente | Para qué | En el servidor del proyecto |
|---|---|---|
| **Metamod:Source + SourceMod** | Base de todos los plugins | SourceMod 1.12.0.7230 |
| **Zonemod / SirPlease (Confogl)** | El modo competitivo, el `ready-up` y `sm_forcematch` que usa el loader | Confogl's Competitive Mod 2.6.1 |
| **left4dhooks** | Lo usan todos los plugins | Instalado |
| **Extensión System2** | Hace las peticiones HTTP a la web | Versión 3.0 (CEDAPug recomienda la 3.3.2) |

- System2 es una **extensión**: va en `addons/sourcemod/extensions/`, no en `plugins/`.
- En Linux, System2 a veces no carga hasta ejecutar `apt-get install lib32stdc++6` y borrar `bin/libgcc_s.so.1` y `bin/libstdc++.so.6` de la carpeta del juego. En el servidor del proyecto System2 ya carga correctamente.
- Un plugin de `ready-up` que avise cuándo empieza la ronda (Zonemod lo trae).

## Qué hay en `gameserver/` y qué hace cada plugin

| Plugin | Versión | Origen | Qué hace | Habla con la web |
|---|---|---|---|---|
| `l4d2_cedapug_detect` | 6 | CEDAPug, sin cambios | Detecta cuando empieza la partida, avisa "Game started" y "Game ended" y reparte los avisos a los demás | `cedaping`, `gameregionmap` |
| `l4d2_cedapug_rank` | 7 | CEDAPug, sin cambios | Manda los puntos de cada capítulo y el resultado final | `rankdata` |
| `l4d2_cedapug_robocop` | 14 | CEDAPug, sin cambios | Moderación automática: banea por abandonar, AFK o no ponerse listo | `ban2`, `startban` |
| `l4d2_cedapug_restarter` | 3 | CEDAPug, sin cambios | Al terminar la partida expulsa a todos y **cierra el servidor a la fuerza** | nada |
| `l4d2_cedapug_reserve` | 2 | CEDAPug, **modificado** | Solo deja entrar a jugadores de una partida activa y a administradores | `reserve` |
| `l4d2_worldanti_loader` | 4.0 | **Propio** | Carga el modo y el mapa cuando entra el primer jugador | `pending` |
| `l4d2_worldanti_teams` | 1 | **Propio** (nuevo, sin probar en el servidor real) | Mueve a cada jugador a su bando durante el ready-up de la primera ronda y bloquea el cambio de bando hasta que esa ronda termina | `team` |

- Los cuatro primeros están **compilados** en `gameserver/plugins/`, tal cual salen del repositorio público de CEDAPug (https://github.com/LuckyServ/cedapug_gameserver_integration). Su código y su licencia (AGPL-3.0) están en `fuentes/cedapug-original/`.
- `reserve`, `worldanti_loader` y `worldanti_teams` hay que **compilarlos** (ver `gameserver/COMPILAR.txt`).
- **`sub` ya no se usa.** Si lo tienes cargado, descárgalo y borra su `.smx`. Si queda cargado, `!sub` mostrará un error porque la web ya no tiene esa ruta.

## Instalación paso a paso

1. **Plugins ya compilados.** Sube `gameserver/plugins/*.smx` a `left4dead2/addons/sourcemod/plugins/`.
2. **Compila `reserve`, `worldanti_loader` y `worldanti_teams`** siguiendo `gameserver/COMPILAR.txt` y sube sus `.smx` a la misma carpeta.
3. **Clave y dirección.** Copia `gameserver/cedapug_settings.txt` a `left4dead2/addons/sourcemod/data/` y edítalo:
   ```
   "apiKey"   "tu GAME_API_KEY"
   "url"      "https://TU-WEB.onrender.com/game/"
   ```
   La URL lleva la barra final. La clave es la misma que `GAME_API_KEY` en Render.
4. **Reinicia el servidor** o carga los plugins con `sm plugins load <nombre>`.
5. **Prueba la conexión.** Dentro del juego, como administrador, escribe `sm_cedaping`. Debe salir "WorldAnti: conexión correcta con la web." y en Logs de Render `[game] cedaping -> 200`.
6. **Modos.** En Render pon `MATCH_CONFIG_4V4`, `MATCH_CONFIG_1V1` y `MATCH_CONFIG_5V5` con el nombre exacto de la carpeta del modo en `cfg/cfgogl/`. Para comprobar que existe, con el servidor vacío: `sm_forcematch <modo>`. Si dice "Config ... not found!", el nombre no coincide.

**Orden recomendado para activarlos** (probando uno por uno): `detect` y `rank`, luego `loader`, `teams`, `robocop`, `reserve` y por último `restarter`.

## Cómo se ayudan los plugins (una partida completa)

1. **Cola.** Los jugadores entran a la cola en la web. Al llenarse, tienen 20 s para aceptar (suena un aviso).
2. **Votación.** En 4v4 y 5v5 votan entre 3 mapas durante 30 s. Al cerrar aparece el botón de conexión. En 1v1 el mapa sale al azar y no hay votación.
3. **Entrada.** Los jugadores se conectan. `reserve` expulsa a quien no esté en una partida de la web.
4. **Carga del modo.** Cuando hay alguien **dentro del juego** (no en la pantalla de carga), `worldanti_loader` pregunta a la web (`pending`). Si hay partida lista, avisa en el chat con una cuenta regresiva, confirma a la web que la recibió y ejecuta `sm_forcematch <modo> <mapa>` (o `sm_forcechangematch` si ya había otro modo cargado).
5. **Bandos.** Con el modo ya cargado, `worldanti_teams` pregunta a la web en qué bando empieza cada jugador y lo mueve (Supervivientes o Infectados). Los administradores y quien no sea de la partida no se tocan.
6. **Inicio.** Los jugadores dan `!ready`. Cuando empieza la primera ronda en vivo, `detect` avisa a la web (`gameregionmap`) y anuncia "Game started". La web pasa la partida a "en juego".
7. **Durante la partida.** `rank` manda los puntos al final de cada capítulo. `robocop` vigila a los jugadores.
8. **Final.** `detect` anuncia "Game ended" cuando quedan 3 jugadores o menos, o cuando `robocop` banea a alguien. 5 s después `rank` manda el resultado final (solo si los dos equipos ya tienen puntos) y `restarter` expulsa a todos y reinicia el servidor.
9. **Resultado.** La web guarda el marcador, calcula el MMR y cierra la partida. Si hubo un baneo y no llegó marcador, la cancela 20 s después sin cambiar el MMR.

## Reglas de `robocop`

- Vigila desde que `detect` anuncia el inicio. **El primer ready-up no tiene límite de 4 minutos**; a partir de la segunda ronda sí.
- **No listo en un ready-up:** solo cuenta con **exactamente 8 humanos** en los equipos. Avisa a los 3:30 y banea a los 4:00.
- **AFK o espectador durante la ronda:** sin mouse, teclas ni chat durante 10 s o más. Los muertos y la pausa no cuentan.
- **Desconectado sin volver:** mismo límite de 4 minutos.
- **`startban`:** a los 8 minutos de cargado el plugin, si la ronda no empezó, banea a quien nunca llegó al servidor y la web cancela la partida.
- El baneo termina la partida y bloquea la cola de ese jugador (`BAN_MINUTES`).
- Los administradores nunca son baneados.
- También bloquea los `callvote kick` contra jugadores activos.

## Comandos de administrador (en el juego)

| Comando | Qué hace |
|---|---|
| `sm_cedaping` | Prueba la conexión con la web |
| `sm_checkme` | `reserve` pregunta a la web por tu cuenta |
| `sm_waequipos` | `worldanti_teams` muestra el estado de cada jugador (bando, asignado, bloqueado) |

Para pruebas libres sin `reserve`: `sm plugins unload l4d2_cedapug_reserve`.

## Cosas importantes a saber

- **`restarter` cierra el servidor a propósito** (`crash`). Solo sirve si tu hosting lo vuelve a encender solo. En Bisect Hosting se comprobó que lo hace. Con `restarter` ya no hace falta recargar `detect` y `rank` a mano, porque el servidor arranca limpio.
- **Zonemod recarga todos los plugins al cargar un modo.** Por eso el loader guarda su estado en ConVars (`worldanti_last_match`, `worldanti_ack_done`) y confirma la partida a la web **antes** de cargar el modo. Después de confirmar no hace ninguna petición más.
- **`reserve` solo vigila hasta que empieza la partida.** Quien se conecta después ya no es expulsado. Si la web está dormida o no responde, no expulsa a nadie.
- **`detect` y `rank` avisan una sola vez por ejecución**: sin `restarter` hay que recargarlos entre partidas (`sm plugins reload l4d2_cedapug_detect` y lo mismo con `l4d2_cedapug_rank`).
- **Sin `restarter`, el loader no carga una segunda partida** mientras queden jugadores dentro del servidor: después de confirmar la primera no hace más peticiones y solo vuelve a preguntar cuando el servidor se reinicia (o queda vacío 10 minutos).
- Los plugins están pensados para **4v4**. En 1v1 y 5v5 la cola y el loader funcionan, pero `detect`, `rank` y la regla de 8 humanos de `robocop` no se activan igual.
- **Bandos (`worldanti_teams`):** solo se asignan en la **primera ronda del primer capítulo**. Cuando `detect` avisa del inicio, la web deja de responder y el juego intercambia los bandos solo, sin que el plugin intervenga. El bloqueo de cambio de bando dura hasta que termina esa primera ronda: después se desactiva porque el plugin `l4d2_fix_team_shuffle` de Zonemod usa `jointeam 2` para restaurar los equipos entre capítulos. Quien se reconecta después de la primera ronda no es asignado y puede elegir bando. Se apaga el bloqueo con `worldanti_teams_lock 0`. Comando de administrador `sm_waequipos` para ver el estado.
- **No usar cedapug.com.** Los plugins originales apuntan a su web; aquí la URL y la clave vienen de `cedapug_settings.txt`. Las versiones más nuevas de CEDAPug no son públicas y podrían usar otra API, así que no se recomienda mezclarlas con esta página.

## Problema conocido: cierres inesperados
En dos partidas el servidor se cerró con `terminate called after throwing an instance of 'std::system_error' what(): Resource temporarily unavailable` (no es falta de memoria). La causa **no está confirmada**. El loader v4 no hace ninguna petición durante la partida. Si vuelve a ocurrir: pregunta a Bisect por el límite de procesos o hilos del servidor y consigue el reporte completo del cierre.

---

## Lista antes de presentar
- [ ] Borrar `TEST_SIZE` en Render (con ella las colas se llenan con 2 jugadores).
- [ ] `BAN_MINUTES` en `30` o sin definir.
- [ ] Cambiar `STEAM_API_KEY`, `GAME_API_KEY` y `SESSION_SECRET` si salieron en capturas; actualizar Render y `cedapug_settings.txt`.
- [ ] Abrir la web unos 5 minutos antes (Render gratis se duerme).
- [ ] `sm_cedaping` responde 200.
- [ ] Guardar una copia de la carpeta del proyecto.

## Ideas pendientes
- `!gg` (rendición) con plugin propio y ruta `/game/gg` en la web.
- Que `robocop` también banee en el primer ready-up.
- Base de datos externa para que el MMR y las partidas no se pierdan.
- Tabla de clasificación e historial de partidas.

## Créditos y licencias
- Plugins `detect`, `rank`, `robocop` y `restarter`: CEDAPug / LuckyServ, licencia **AGPL-3.0** (`gameserver/fuentes/cedapug-original/`).
- Extensión System2 (dordnung) y left4dhooks: de sus autores, no incluidas.
- Tipografías Anton, Teko y Barlow: licencia SIL Open Font License.
- Sonido de aviso y video de fondo: aportados por el autor del proyecto.
