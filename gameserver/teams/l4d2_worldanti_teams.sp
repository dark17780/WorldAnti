// WorldAnti Teams v1
// Pone a cada jugador en el bando que le toca (Supervivientes o Infectados) durante el ready-up de la PRIMERA ronda.
//
// - La web decide el bando (SURVIVORS_START: al azar, A o B) y lo entrega en /game/team. Solo responde mientras la
//   partida esta "esperando": cuando detect avisa del inicio, la web deja de asignar. Asi que nunca se reasigna en
//   la segunda ronda ni en los capitulos siguientes: el juego intercambia los bandos solo.
// - Los jugadores que no son de la partida (casters, espectadores) reciben "no tocar" (team 0) y se quedan como estan.
// - Los administradores que entraron por la cola tambien se asignan. Quien no es de la partida no se toca.
// - NO bloquea el cambio de bando (por ahora). Cada jugador se mueve una vez y despues no se le vuelve a tocar.
// - Si la web no responde o el jugador no se puede mover, NO hace nada (no bloquea ni expulsa a nadie).
// - Solo actua en versus con un modo de Zonemod/Confogl cargado. Una sola peticion en vuelo a la vez.
//
// Comando de administrador:  sm_waequipos   (muestra el estado de cada jugador)

#include <sourcemod>
#include <sdktools>
#include <left4dhooks>
#include <json>
#include <l4d2_cedapug>

#define TEAM_SPEC            1
#define TEAM_SURVIVOR        2
#define TEAM_INFECTED        3

#define CHECK_INTERVAL       2.0     // segundos entre revisiones
#define MAP_SETTLE_SECONDS   6.0     // espera tras cargar el mapa antes de empezar a mover gente
#define MAX_ASKS             6       // consultas a la web por jugador antes de rendirse
#define ASK_RETRY_SECONDS    6.0     // espera tras una consulta fallida
#define REQUEST_STALE        20.0    // si una peticion no responde en tanto tiempo se considera perdida
#define MAX_MOVE_TRIES       10      // intentos de mover a un jugador (uno cada CHECK_INTERVAL)

// Native del plugin de Zonemod (confogl). Es opcional.
native bool LGO_IsMatchModeLoaded();

char TEAM_ENDPOINT[] = "team";

int   g_Want[MAXPLAYERS + 1];        // 0 = sin consultar, -1 = no tocar, 2 / 3 = bando asignado
int   g_Asks[MAXPLAYERS + 1];
int   g_MoveTries[MAXPLAYERS + 1];
bool  g_Done[MAXPLAYERS + 1];       // ya quedo en su bando

bool  g_InFlight;
float g_FlightSince;
float g_NextAsk;
float g_MapStart;

public Plugin myinfo =
{
    name = "WorldAnti Teams",
    author = "WorldAnti",
    description = "Puts each player on the side the WorldAnti website assigned for the first round.",
    version = "1.1",
    url = ""
};

public APLRes AskPluginLoad2(Handle myself, bool late, char[] error, int err_max)
{
    MarkNativeAsOptional("LGO_IsMatchModeLoaded");
    return APLRes_Success;
}

public void OnPluginStart()
{
    RegAdminCmd("sm_waequipos", Cmd_Status, ADMFLAG_GENERIC, "Muestra el estado de la asignacion de bandos de WorldAnti");

    g_MapStart = GetEngineTime();
    CreateTimer(CHECK_INTERVAL, Timer_Check, _, TIMER_REPEAT);
}

public void OnMapStart()
{
    g_MapStart = GetEngineTime();
}

// detect avisa de que la partida empezo: ya no se asigna nada
public void OnCedapugStarted(int regionArg)
{
    region = regionArg;
}

public void OnClientDisconnect(int client)
{
    if (client < 1 || client > MaxClients)
    {
        return;
    }

    g_Want[client] = 0;
    g_Asks[client] = 0;
    g_MoveTries[client] = 0;
    g_Done[client] = false;
}

bool IsMatchModeLoaded()
{
    if (GetFeatureStatus(FeatureType_Native, "LGO_IsMatchModeLoaded") != FeatureStatus_Available)
    {
        return true;    // sin Confogl basta con que sea versus
    }

    return LGO_IsMatchModeLoaded();
}

bool ShouldWork()
{
    if (IS_CEDAPUG_GAME)
    {
        return false;
    }

    if (GetEngineTime() - g_MapStart < MAP_SETTLE_SECONDS)
    {
        return false;
    }

    if (!L4D_HasPlayerControlledZombies())
    {
        return false;
    }

    return IsMatchModeLoaded();
}

public Action Timer_Check(Handle timer)
{
    if (!ShouldWork())
    {
        return Plugin_Continue;
    }

    if (g_InFlight && GetEngineTime() - g_FlightSince > REQUEST_STALE)
    {
        g_InFlight = false;
    }

    AskWeb();

    for (int client = 1; client <= MaxClients; client++)
    {
        if (IsHuman(client) && g_Want[client] >= TEAM_SURVIVOR)
        {
            ApplyTeam(client);
        }
    }

    return Plugin_Continue;
}

// Una sola peticion con todos los jugadores que faltan por consultar.
void AskWeb()
{
    if (g_InFlight || GetEngineTime() < g_NextAsk)
    {
        return;
    }

    char authId[MAX_STR_LEN];
    int count = 0;
    JSON_Array players = new JSON_Array();

    for (int client = 1; client <= MaxClients; client++)
    {
        if (!IsHuman(client) || g_Want[client] != 0)
        {
            continue;
        }

        if (!GetClientAuthId(client, AuthId_SteamID64, authId, STEAMID_SIZE, false))
        {
            continue;
        }

        g_Asks[client]++;
        if (g_Asks[client] > MAX_ASKS)
        {
            g_Want[client] = -1;    // la web no contesta: no tocar a este jugador
            continue;
        }

        players.PushString(authId);
        count++;
    }

    if (count == 0)
    {
        json_cleanup_and_delete(players);
        return;
    }

    char body[MAX_DATA_SIZE];
    char dataToSend[MAX_DATA_SIZE];

    JSON_Object root = new JSON_Object();
    root.SetObject("players", players);
    root.Encode(body, sizeof(body));
    json_cleanup_and_delete(root);

    strcopy(dataToSend, sizeof(dataToSend), "data=");
    StrCat(dataToSend, sizeof(dataToSend), body);

    g_InFlight = true;
    g_FlightSince = GetEngineTime();
    g_NextAsk = GetEngineTime() + ASK_RETRY_SECONDS;
    Cedapug_SendPostRequest(TEAM_ENDPOINT, dataToSend, TeamCallback);
}

void TeamCallback(bool success, const char[] error, System2HTTPRequest request, System2HTTPResponse response, HTTPRequestMethod method)
{
    g_InFlight = false;

    if (!success || response.ContentLength <= 0)
    {
        return;     // se reintenta tras ASK_RETRY_SECONDS
    }

    char[] content = new char[response.ContentLength + 1];
    response.GetContent(content, response.ContentLength + 1);
    JSON_Object obj = json_decode(content);

    if (obj == null)
    {
        return;
    }

    JSON_Object teams = obj.GetObject("teams");
    if (teams != null)
    {
        char authId[MAX_STR_LEN];

        for (int client = 1; client <= MaxClients; client++)
        {
            if (!IsHuman(client) || g_Want[client] != 0)
            {
                continue;
            }

            if (!GetClientAuthId(client, AuthId_SteamID64, authId, STEAMID_SIZE, false))
            {
                continue;
            }

            int team = teams.GetInt(authId, -1);

            if (team == TEAM_SURVIVOR || team == TEAM_INFECTED)
            {
                g_Want[client] = team;
                g_MoveTries[client] = 0;
                LogMessage("[WorldAnti Teams] %N -> %s", client, team == TEAM_SURVIVOR ? "Survivors" : "Infected");
            }
            else if (team == 0)
            {
                g_Want[client] = -1;    // no es de la partida (caster, espectador) o la partida ya empezo
            }
        }
    }

    json_cleanup_and_delete(obj);
    g_NextAsk = GetEngineTime() + 0.5;
}

void ApplyTeam(int client)
{
    int want = g_Want[client];

    if (GetClientTeam(client) == want)
    {
        // Ya esta en su bando: se le avisa y no se le vuelve a tocar
        g_Want[client] = -1;
        g_Done[client] = true;

        if (want == TEAM_SURVIVOR)
        {
            CPrintToChat(client, "{green}WorldAnti: {default}Empiezas en el equipo de {olive}Supervivientes{default}.");
        }
        else
        {
            CPrintToChat(client, "{green}WorldAnti: {default}Empiezas en el equipo de {olive}Infectados{default}.");
        }

        return;
    }

    g_MoveTries[client]++;
    if (g_MoveTries[client] > MAX_MOVE_TRIES)
    {
        LogMessage("[WorldAnti Teams] no se pudo mover a %N (bando %d); se deja como esta", client, want);
        g_Want[client] = -1;
        return;
    }

    MoveToTeam(client, want);
}

void MoveToTeam(int client, int team)
{
    if (GetClientTeam(client) != TEAM_SPEC)
    {
        ChangeClientTeam(client, TEAM_SPEC);
    }

    if (team == TEAM_INFECTED)
    {
        ChangeClientTeam(client, TEAM_INFECTED);
        return;
    }

    // Supervivientes: hay que tomar el control de un bot (misma tecnica que playermanagement.sp de Zonemod)
    if (FindSurvivorBot() > 0)
    {
        int flags = GetCommandFlags("sb_takecontrol");
        SetCommandFlags("sb_takecontrol", flags & ~FCVAR_CHEAT);
        FakeClientCommand(client, "sb_takecontrol");
        SetCommandFlags("sb_takecontrol", flags);
    }
    else
    {
        FakeClientCommand(client, "jointeam 2");
    }
}

int FindSurvivorBot()
{
    for (int client = 1; client <= MaxClients; client++)
    {
        if (IsClientInGame(client) && IsFakeClient(client) && GetClientTeam(client) == TEAM_SURVIVOR)
        {
            return client;
        }
    }

    return -1;
}

Action Cmd_Status(int client, int args)
{
    ReplyToCommand(client, "[WorldAnti Teams] activo=%d peticionEnVuelo=%d", ShouldWork() ? 1 : 0, g_InFlight ? 1 : 0);

    for (int i = 1; i <= MaxClients; i++)
    {
        if (IsHuman(i))
        {
            ReplyToCommand(client, "  %N: bando=%d pedido=%d listo=%d consultas=%d", i, GetClientTeam(i), g_Want[i], g_Done[i] ? 1 : 0, g_Asks[i]);
        }
    }

    return Plugin_Handled;
}
