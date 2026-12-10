// WorldAnti Loader
// Cuando todos aceptan la partida en la web y votan el mapa, carga solo el modo (Zonemod) y el mapa en el servidor,
// para no tener que escribir !match ni cambiar el mapa a mano.
//
// Flujo (version 3):
//  1. NO le pregunta nada a la web hasta que haya al menos un jugador DENTRO del juego (no en la pantalla de carga).
//     Asi tambien funciona con el servidor en reposo: este no ejecuta plugins hasta que alguien se conecta.
//  2. En cuanto hay alguien dentro, le pregunta a la web. Si hay una partida lista, avisa en el chat e inicia
//     una cuenta regresiva de COUNTDOWN_SECONDS segundos.
//  3. Al llegar a cero carga el modo y el mapa.
//  4. En cada pregunta le dice a la web cual fue la ultima partida cargada (ack), para que la web sepa que llego.
//
// Solo acepta nombres con letras, numeros, guion y guion bajo: nunca ejecuta texto libre.

#include <sourcemod>
#include <sdktools>
#include <left4dhooks>
#include <json>
#include <l4d2_cedapug>

#define TICK_SECONDS       1.0     // cada cuanto revisa el estado
#define POLL_EVERY         2       // cada cuantos ticks pregunta a la web (cuando hay alguien dentro y no hay partida guardada)
#define COUNTDOWN_SECONDS  10      // cuenta regresiva antes de cargar el modo y el mapa
#define REQUEST_TIMEOUT    20.0    // si una pregunta a la web no responde, se descarta

// Native del plugin de Zonemod (confogl). Es opcional: si no existe, se asume que no hay modo cargado.
native bool LGO_IsMatchModeLoaded();

char PENDING_ENDPOINT[] = "pending";
ConVar g_LastMatch;

int   g_Ticks;
bool  g_Requesting;
float g_RequestTime;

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
    version = "3",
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
    g_Ticks = POLL_EVERY;
    CreateTimer(TICK_SECONDS, LoaderTick, 0, TIMER_REPEAT);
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
    int humans = CountHumans();
    float curTime = GetEngineTime();

    if (!g_HasPending)
    {
        if (g_Requesting && curTime - g_RequestTime > REQUEST_TIMEOUT)
        {
            g_Requesting = false;
        }

        if (humans < 1)
        {
            // Nadie dentro: no pregunta. El primero que entre dispara la pregunta de inmediato.
            g_Ticks = POLL_EVERY;
            return Plugin_Continue;
        }

        g_Ticks++;

        if (!g_Requesting && g_Ticks >= POLL_EVERY)
        {
            g_Ticks = 0;
            AskWeb(curTime);
        }

        return Plugin_Continue;
    }

    // Hay una partida guardada: cuenta regresiva (se reinicia si se queda sin jugadores dentro)
    if (humans < 1)
    {
        g_CountStart = 0.0;
        return Plugin_Continue;
    }

    if (g_CountStart == 0.0)
    {
        g_CountStart = curTime;
        g_LastShown = 0;
    }

    int remaining = COUNTDOWN_SECONDS - RoundToFloor(curTime - g_CountStart);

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

void AskWeb(float curTime)
{
    char dataToSend[MAX_DATA_SIZE];
    Format(dataToSend, sizeof(dataToSend), "ping=1&ack=%d", g_LastMatch.IntValue);

    g_Requesting = true;
    g_RequestTime = curTime;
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
    g_Requesting = false;

    if (!success || response.ContentLength <= 1 || response.ContentLength > 150)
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

    if (g_HasPending || matchId <= 0 || matchId == g_LastMatch.IntValue || !IsSafeName(parts[1], true) || !IsSafeName(parts[2], false))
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
    g_LastMatch.SetInt(g_PendingId);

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
