// WorldAnti Loader
// Cuando todos aceptan la partida en la web, carga solo el modo (Zonemod) y el mapa en el servidor,
// para no tener que escribir !match ni cambiar el mapa a mano.
// Cada 5 segundos le pregunta a la web si hay una partida lista (endpoint "pending").
// Solo acepta nombres con letras, numeros, guion y guion bajo: nunca ejecuta texto libre.

#include <sourcemod>
#include <sdktools>
#include <left4dhooks>
#include <json>
#include <l4d2_cedapug>

#define POLL_SECONDS 5.0
#define MAP_DELAY 15.0   // segundos entre cargar el modo y cambiar el mapa (el modo recarga el mapa actual)

char PENDING_ENDPOINT[] = "pending";
char g_PendingMap[64];
ConVar g_LastMatch;

public Plugin myinfo =
{
    name = "WorldAnti Loader",
    author = "WorldAnti",
    description = "Loads the match mode and map chosen by the WorldAnti website.",
    version = "1",
    url = ""
};

public void OnPluginStart()
{
    g_LastMatch = CreateConVar("worldanti_last_match", "0", "Last WorldAnti match loaded (do not touch)", FCVAR_DONTRECORD | FCVAR_UNLOGGED);
    CreateTimer(POLL_SECONDS, PollPending, 0, TIMER_REPEAT);
}

Action PollPending(Handle timer)
{
    char dataToSend[MAX_DATA_SIZE];
    strcopy(dataToSend, sizeof(dataToSend), "ping=1");
    Cedapug_SendPostRequest(PENDING_ENDPOINT, dataToSend, PendingCallback);
    return Plugin_Continue;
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

void PendingCallback(bool success, const char[] error, System2HTTPRequest request, System2HTTPResponse response, HTTPRequestMethod method)
{
    if (!success || response.ContentLength <= 1 || response.ContentLength > 150)
    {
        return;
    }

    char[] content = new char[response.ContentLength + 1];
    response.GetContent(content, response.ContentLength + 1);

    char parts[3][64];

    if (ExplodeString(content, "|", parts, 3, 64) != 3)
    {
        return;
    }

    int matchId = StringToInt(parts[0]);

    if (matchId <= 0 || matchId == g_LastMatch.IntValue || !IsSafeName(parts[1], true) || !IsSafeName(parts[2], false))
    {
        return;
    }

    g_LastMatch.SetInt(matchId);
    strcopy(g_PendingMap, sizeof(g_PendingMap), parts[2]);
    CPrintToChatAll("{green}WorldAnti: {default}Cargando el modo y el mapa de la partida...");

    if (parts[1][0] != '\0')
    {
        ServerCommand("sm_forcematch %s", parts[1]);
    }

    CreateTimer(MAP_DELAY, ChangeMapTimer);
}

Action ChangeMapTimer(Handle timer)
{
    if (IsMapValid(g_PendingMap))
    {
        ServerCommand("changelevel %s", g_PendingMap);
    }

    return Plugin_Stop;
}
