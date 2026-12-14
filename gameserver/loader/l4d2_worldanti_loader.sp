// WorldAnti Loader v4
// Cuando todos aceptan la partida en la web y votan el mapa, carga solo el modo (Zonemod) y el mapa en el servidor.
//
// Fases (el estado vive en ConVars, porque cargar un modo descarga y recarga los plugins y las variables normales se pierden):
//  1. ESPERANDO  (worldanti_last_match = 0): pregunta a la web cada POLL_EVERY s, solo si hay un humano DENTRO del juego
//                y nunca con mas de una peticion en vuelo.
//  2. CUENTA     (la web entrego una partida): cuenta regresiva de COUNTDOWN_SECONDS s con avisos en el chat.
//  3. CARGA      al llegar a cero: guarda el id en worldanti_last_match, manda el ack a la web ANTES de cargar el modo
//                (asi llega aunque el plugin se recargue) y ejecuta sm_forcematch / sm_forcechangematch / changelevel.
//  4. CONFIRMAR  (last_match > 0, ack_done = 0): reintenta el ack cada ACK_RETRY s hasta que la web responde 200.
//  5. LISTO      (ack_done = 1): CERO peticiones. El servidor se reinicia al terminar la partida y todo vuelve a la fase 1.
//
// Solo acepta nombres con letras, numeros, guion y guion bajo: nunca ejecuta texto libre.

#include <sourcemod>
#include <sdktools>
#include <left4dhooks>
#include <json>
#include <l4d2_cedapug>

#define TICK_SECONDS         1.0      // cada cuanto revisa el estado
#define POLL_EVERY           5        // ticks entre preguntas a la web mientras espera una partida
#define COUNTDOWN_SECONDS    12       // cuenta regresiva antes de cargar el modo y el mapa
#define ACK_RETRY            10.0     // segundos entre reintentos del ack
#define REQUEST_STALE        60.0     // si una peticion no responde en tanto tiempo se considera perdida (limita la fuga de hilos)
#define EMPTY_RESET_SECONDS  600.0    // seguro: si el servidor se queda vacio tanto tiempo sin reiniciarse, vuelve a la fase 1

// Native del plugin de Zonemod (confogl). Es opcional: si no existe, se asume que no hay modo cargado.
native bool LGO_IsMatchModeLoaded();

char PENDING_ENDPOINT[] = "pending";

ConVar g_LastMatch;     // ultima partida cargada (sobrevive a la recarga de plugins)
ConVar g_AckDone;       // 1 = la web ya confirmo ese ack

int   g_Ticks;
int   g_InFlight;       // peticiones HTTP en vuelo
float g_FlightSince;
int   g_SentAck;
float g_LastAckTry;
float g_EmptySince;

bool  g_HasPending;
int   g_PendingId;
int   g_PendingSame;
float g_CountStart;
int   g_LastShown;
char  g_PendingCfg[64];
char  g_PendingMap[64];

public Plugin myinfo =
{
    name = "WorldAnti Loader",
    author = "WorldAnti",
    description = "Loads the match mode and map chosen by the WorldAnti website, once a player is inside.",
    version = "4.0",
    url = ""
};

public APLRes AskPluginLoad2(Handle myself, bool late, char[] error, int err_max)
{
    MarkNativeAsOptional("LGO_IsMatchModeLoaded");
    return APLRes_Success;
}

bool IsModeLoaded()
{
    return GetFeatureStatus(FeatureType_Native, "LGO_IsMatchModeLoaded") == FeatureStatus_Available && LGO_IsMatchModeLoaded();
}

public void OnPluginStart()
{
    g_LastMatch = CreateConVar("worldanti_last_match", "0", "Last WorldAnti match loaded (do not touch)", FCVAR_DONTRECORD | FCVAR_UNLOGGED);
    g_AckDone   = CreateConVar("worldanti_ack_done",   "0", "Web confirmed the last match (do not touch)", FCVAR_DONTRECORD | FCVAR_UNLOGGED, true, 0.0, true, 1.0);

    g_Ticks = POLL_EVERY;
    CreateTimer(TICK_SECONDS, LoaderTick, 0, TIMER_REPEAT);

    // Si despues de cargar un modo ves aqui last_match=0, los ConVars NO sobreviven a la recarga: avisame.
    LogMessage("[WorldAnti] INICIADO last_match=%d ack_done=%d", g_LastMatch.IntValue, g_AckDone.IntValue);
}

// Jugadores humanos que ya estan dentro del juego (no cuenta a los que siguen en la pantalla de carga)
int CountHumans()
{
    int count = 0;

    for (int i = 1; i <= MaxClients; i++)
    {
        if (IsClientInGame(i) && !IsFakeClient(i))
        {
            count++;
        }
    }

    return count;
}

Action LoaderTick(Handle timer)
{
    float now = GetEngineTime();
    int humans = CountHumans();
    int last = g_LastMatch.IntValue;

    // Una peticion que nunca responde no puede bloquear el plugin para siempre, pero tampoco se acumulan: maximo una por REQUEST_STALE
    if (g_InFlight > 0 && now - g_FlightSince > REQUEST_STALE)
    {
        g_InFlight = 0;
    }

    // ---- Fase 2: hay una partida entregada por la web, cuenta regresiva ----
    if (g_HasPending)
    {
        if (humans < 1)
        {
            g_CountStart = 0.0;     // se reinicia si se queda sin jugadores dentro
            return Plugin_Continue;
        }

        if (g_CountStart == 0.0)
        {
            g_CountStart = now;
            g_LastShown = 0;
        }

        int remaining = COUNTDOWN_SECONDS - RoundToFloor(now - g_CountStart);

        if (remaining <= 0)
        {
            LaunchPending();
            return Plugin_Continue;
        }

        if (remaining != g_LastShown && (remaining == COUNTDOWN_SECONDS || remaining == 5 || remaining <= 3))
        {
            g_LastShown = remaining;
            CPrintToChatAll("{green}WorldAnti: {default}Cargando el modo y el mapa en {green}%d{default}...", remaining);
        }

        return Plugin_Continue;
    }

    // ---- Fases 4 y 5: ya se cargo una partida en este servidor ----
    if (last > 0)
    {
        if (!g_AckDone.BoolValue)
        {
            // Fase 4: confirmar a la web (reintenta hasta que responda 200)
            if (g_InFlight == 0 && now - g_LastAckTry >= ACK_RETRY)
            {
                g_LastAckTry = now;
                SendPing();
            }

            return Plugin_Continue;
        }

        // Fase 5: confirmada. No se hace ninguna peticion.
        // Seguro por si el servidor NO se reinicia solo: tras mucho rato vacio vuelve a escuchar partidas nuevas.
        if (humans < 1)
        {
            if (g_EmptySince == 0.0)
            {
                g_EmptySince = now;
            }
            else if (now - g_EmptySince >= EMPTY_RESET_SECONDS)
            {
                LogMessage("[WorldAnti] servidor vacio %.0f s: vuelve a esperar partidas", EMPTY_RESET_SECONDS);
                g_LastMatch.SetInt(0);
                g_AckDone.SetBool(false);
                g_EmptySince = 0.0;
                g_Ticks = POLL_EVERY;
            }
        }
        else
        {
            g_EmptySince = 0.0;
        }

        return Plugin_Continue;
    }

    // ---- Fase 1: esperando una partida ----
    if (humans < 1)
    {
        // Nadie dentro: no pregunta. El primero que entre dispara la pregunta de inmediato.
        g_Ticks = POLL_EVERY;
        return Plugin_Continue;
    }

    g_Ticks++;

    if (g_InFlight == 0 && g_Ticks >= POLL_EVERY)
    {
        g_Ticks = 0;
        SendPing();
    }

    return Plugin_Continue;
}

void SendPing()
{
    char dataToSend[MAX_DATA_SIZE];

    g_SentAck = g_LastMatch.IntValue;
    Format(dataToSend, sizeof(dataToSend), "ping=1&ack=%d", g_SentAck);

    g_InFlight++;
    g_FlightSince = GetEngineTime();
    Cedapug_SendPostRequest(PENDING_ENDPOINT, dataToSend, PendingCallback);
}

bool IsSafeName(const char[] text, bool allowEmpty)
{
    int len = strlen(text);

    if (len == 0)
    {
        return allowEmpty;
    }

    for (int i = 0; i < len; i++)
    {
        int c = text[i];
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';

        if (!ok)
        {
            return false;
        }
    }

    return true;
}

// Respuesta de la web: "0" (nada) o "id|modo|mapa|igual" (la web puede agregar un quinto campo; se ignora)
void PendingCallback(bool success, const char[] error, System2HTTPRequest request, System2HTTPResponse response, HTTPRequestMethod method)
{
    if (g_InFlight > 0)
    {
        g_InFlight--;
    }

    if (!success || response.StatusCode != 200)
    {
        return;
    }

    int last = g_LastMatch.IntValue;

    // Ya hay una partida cargada: esta respuesta solo sirve para saber que la web recibio el ack. Nunca carga otra.
    if (last > 0)
    {
        if (g_SentAck == last && !g_AckDone.BoolValue)
        {
            g_AckDone.SetBool(true);
            LogMessage("[WorldAnti] ack de la partida %d confirmado por la web", last);
        }

        return;
    }

    if (response.ContentLength <= 1 || response.ContentLength > 150)
    {
        return;
    }

    char[] content = new char[response.ContentLength + 1];
    response.GetContent(content, response.ContentLength + 1);

    char parts[5][64];
    int count = ExplodeString(content, "|", parts, 5, 64);

    if (count != 4 && count != 5)
    {
        return;
    }

    int matchId = StringToInt(parts[0]);

    if (g_HasPending || matchId <= 0 || !IsSafeName(parts[1], true) || !IsSafeName(parts[2], false))
    {
        return;
    }

    g_HasPending = true;
    g_PendingId = matchId;
    g_PendingSame = StringToInt(parts[3]);
    strcopy(g_PendingCfg, sizeof(g_PendingCfg), parts[1]);
    strcopy(g_PendingMap, sizeof(g_PendingMap), parts[2]);
    g_CountStart = 0.0;
}

void LaunchPending()
{
    g_HasPending = false;
    g_CountStart = 0.0;
    g_EmptySince = 0.0;

    g_AckDone.SetBool(false);
    g_LastMatch.SetInt(g_PendingId);
    g_LastAckTry = GetEngineTime();

    // El ack sale AHORA, antes de cargar el modo: sm_forcematch recarga los plugins y este puede descargarse
    // antes de poder mandarlo despues. Si el callback se pierde, la fase 4 lo reintenta desde la instancia nueva.
    SendPing();

    LogMessage("[WorldAnti] cargando partida %d modo='%s' mapa='%s' igual=%d", g_PendingId, g_PendingCfg, g_PendingMap, g_PendingSame);
    CPrintToChatAll("{green}WorldAnti: {default}Cargando el modo y el mapa de la partida...");

    if (g_PendingCfg[0] == '\0')
    {
        // Sin modo: solo cambiar el mapa
        CreateTimer(3.0, ChangeMapTimer);
    }
    else if (!IsModeLoaded())
    {
        // No hay modo cargado: cargarlo y ir al mapa
        ServerCommand("sm_forcematch %s %s", g_PendingCfg, g_PendingMap);
    }
    else if (g_PendingSame == 1)
    {
        // Ya estaba cargado el mismo modo: solo cambiar el mapa
        CreateTimer(3.0, ChangeMapTimer);
    }
    else
    {
        // Habia otro modo cargado: cambiarlo (recarga los plugins) e ir al mapa
        ServerCommand("sm_forcechangematch %s %s", g_PendingCfg, g_PendingMap);
    }
}

Action ChangeMapTimer(Handle timer)
{
    if (IsMapValid(g_PendingMap))
    {
        ServerCommand("changelevel %s", g_PendingMap);
    }

    return Plugin_Stop;
}
