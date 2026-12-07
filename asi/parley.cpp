// Parley.asi - native half of Parley, NPC Dialogue Framework for Crimson Desert. Author: Mikael0.
//
// The conversation itself (lines, options, conditions, actions) runs in the BSX script "parley" (main.lua). This DLL
// draws the dialogue window and Parley's own talk prompt, owns the keyboard and mouse while a conversation is open,
// plays pack voice files, mirrors the packs into the engine's folder and, on the supported game build only, drives a
// few game-internal features (Ctrl-menu "Talk" item, native lines, AI events, mouth carriers).
//
// Engine and DLL talk through small files in <bin64>\BSX\scripts\parley\data\ (BSX can only read and write there);
// docs/PROTOCOL.md lists them all. The main pair:
//   screen.txt (engine -> ASI, UTF-8, one key=value per line)
//       id=17                 screen id (changes with every line)
//       open=1                0 hides the dialogue window
//       name=Elowen           speaker
//       text=Hello there.     the NPC line (may be empty)
//       option=Who are you?   one line per option, in order
//       title=A|B             small lines above the name (accepted; the current layout does not draw them)
//       prompt=F|Talk         Parley's prompt while closed (empty = none); the key drawn is always PromptTalk
//       prompt_name=Elowen    name drawn with the prompt
//       talk_armed=1          a pack NPC with the Ctrl-menu item is in range: swallow CtrlMenuTalk / QuickTalk
//   choice.txt (ASI -> engine): id=<screen id>, option=<1..n; 0 = left with Esc>
//
// The dialogue window is a separate layered window owned by the game window: nothing is injected into the game's
// renderer. Keys while open (game in the foreground): arrows or W/S choose, Enter/E/F/Space confirm, Esc leaves.
// Mouse: Parley's own cursor follows it, hovering selects, left click confirms, wheel chooses, right click leaves.
#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <d2d1.h>
#include <dwrite.h>
#include <algorithm>
#include <atomic>
#include <climits>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <cwctype>
#include <map>
#include <set>
#include <string>
#include <vector>
#include "native_sound.h"
#include "native_speech.h"
#include "send_queue.h"

namespace {

const char* const kVersion = "0.5.2";
const char* const kSupportedGameBuild = "1.0.0.3850";   // native features are tied to this CrimsonDesert.exe
const wchar_t* const kWindowClass = L"ParleyDialogueWindow";
const DWORD kLogLimit = 1024 * 1024;

const UINT WM_PARLEY_KEY = WM_APP + 1;          // dialogue control key; wParam = virtual key
const UINT WM_PARLEY_TALK = WM_APP + 12;        // a talk key was swallowed; wParam = virtual key
const UINT WM_PARLEY_CURSOR = WM_APP + 13;      // mouse moved; lParam = dx, dy
const UINT WM_PARLEY_CLICK = WM_APP + 14;       // left click

const char kDefaultIni[] =
    "[Keys]\r\n"
    "; Keys the game gives the \"Talk\" item added by the data mod: in the Ctrl menu and in the quick prompt (no Ctrl).\r\n"
    "CtrlMenuTalk=G\r\n"
    "QuickTalk=T\r\n"
    "; Key of Parley's own on-screen prompt (NPCs without the Ctrl item).\r\n"
    "PromptTalk=F\r\n"
    "[Audio]\r\n"
    "; Volume of pack voice files (1.0 = as recorded).\r\n"
    "VoiceVolume=1.0\r\n"
    "[Debug]\r\n"
    "; 1 = write bin64\\Parley\\Parley.log (rotated at 1 MiB).\r\n"
    "Log=1\r\n";

struct Screen {
    long long id = -1;
    bool open = false;
    std::wstring name, text;
    std::vector<std::wstring> options;
    std::vector<std::wstring> title;
    std::wstring prompt;       // "Key|Action"; only the action is drawn, with the PromptTalk key
    std::wstring promptName;
};

struct Config {   // Parley.ini; read once at start, before the game window is subclassed
    unsigned keyCtrlMenu = 'G', keyQuick = 'T', keyPrompt = 'F';   // 0 = off
    std::wstring promptKeyName = L"F";
    float voiceVolume = 1.0f;
    bool log = true;
};

HMODULE g_module = nullptr;
std::wstring g_dataDir;     // <bin64>\BSX\scripts\parley\data\ (trailing backslash)
std::wstring g_parleyDir;   // <bin64>\Parley\ (ini, log)
std::wstring g_packsDir;    // <bin64>\Parley\packs\ (dialogue.json and voice files)
Config g_cfg;
bool g_native = false;      // game build matches: features that depend on game addresses are allowed

HWND g_game = nullptr, g_window = nullptr;
std::atomic<HWND> g_windowAtomic{nullptr};
std::atomic<HWND> g_gameAtomic{nullptr};
std::atomic<bool> g_promptMode{false};   // Parley's prompt is on screen: PromptTalk is Parley's
std::atomic<bool> g_talkArmed{false};    // screen.txt talk_armed=1: CtrlMenuTalk / QuickTalk are Parley's
std::atomic<bool> g_visible{false};      // dialogue on screen (keyboard and mouse captured)

Screen g_screen;
FILETIME g_screenTime{};
int g_selection = 0;
long long g_answeredId = -1;   // id of the screen already answered (hidden until another one arrives)
// When the current conversation opened. Confirm keys and clicks are ignored for kConfirmGuardMs after that: the key
// that asked for the conversation (F is also "confirm") pressed twice must not pick the first option by itself.
DWORD g_conversationOpenedAt = 0;
constexpr DWORD kConfirmGuardMs = 400;
bool ConfirmGuarded() { return GetTickCount() - g_conversationOpenedAt < kConfirmGuardMs; }
int g_mode = 0;                // 0 nothing, 1 dialogue, 2 prompt only
int g_testMode = 0;            // PARLEY_TEST=1: draw without the game in front, no input filter, save screen.bmp
                               // PARLEY_TEST=2: the same with the input filter on the host window
long long g_shotTaken = -1;

ID2D1Factory* g_d2d = nullptr;
IDWriteFactory* g_dw = nullptr;
IDWriteTextFormat *g_fmtName = nullptr, *g_fmtOption = nullptr, *g_fmtSubtitle = nullptr, *g_fmtKey = nullptr,
                  *g_fmtPromptName = nullptr;
ID2D1DCRenderTarget* g_rt = nullptr;
HDC g_memDC = nullptr;
HBITMAP g_dib = nullptr;
int g_w = 0, g_h = 0;
std::vector<D2D1_RECT_F> g_optionRects;   // for the mouse

// ---- log --------------------------------------------------------------------------------------------------------
// bin64\Parley\Parley.log, outside the BSX data folder (it has a 4 MiB quota). Rotated to Parley.old.log at 1 MiB.
SRWLOCK g_logLock = SRWLOCK_INIT;

void Log(const wchar_t* fmt, ...) {
    if (!g_cfg.log || g_parleyDir.empty()) return;
    wchar_t line[1024];
    va_list a;
    va_start(a, fmt);
    _vsnwprintf(line, 1023, fmt, a);
    va_end(a);
    line[1023] = 0;
    const std::wstring path = g_parleyDir + L"Parley.log";
    AcquireSRWLockExclusive(&g_logLock);
    WIN32_FILE_ATTRIBUTE_DATA at;
    if (GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &at) && (at.nFileSizeHigh || at.nFileSizeLow >= kLogLimit))
        MoveFileExW(path.c_str(), (g_parleyDir + L"Parley.old.log").c_str(), MOVEFILE_REPLACE_EXISTING);
    if (FILE* f = _wfopen(path.c_str(), L"a, ccs=UTF-8")) {
        SYSTEMTIME t;
        GetLocalTime(&t);
        fwprintf(f, L"%02d:%02d:%02d.%03d %ls\n", t.wHour, t.wMinute, t.wSecond, t.wMilliseconds, line);
        fclose(f);
    }
    ReleaseSRWLockExclusive(&g_logLock);
}

std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), &w[0], n);
    return w;
}

std::string ReadWholeFile(const std::wstring& path) {
    std::string s;
    if (FILE* f = _wfopen(path.c_str(), L"rb")) {
        char b[8192];
        for (size_t n; (n = fread(b, 1, sizeof b, f)) > 0;) s.append(b, n);
        fclose(f);
    }
    return s;
}

// Writes <path>.tmp and renames it over <path>, so the reader never sees half a file. The rename fails while the
// engine is reading the old file, so it is tried again for up to ~100 ms.
bool WriteWholeFile(const std::wstring& path, const std::string& s) {
    const std::wstring tmp = path + L".tmp";
    FILE* f = _wfopen(tmp.c_str(), L"wb");
    if (!f) return false;
    const bool ok = fwrite(s.data(), 1, s.size(), f) == s.size();
    fclose(f);
    for (int i = 0; ok && i < 20; i++) {
        if (MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING)) return true;
        Sleep(5);
    }
    const DWORD error = GetLastError();
    DeleteFileW(tmp.c_str());
    SetLastError(error);
    return false;
}

// ---- configuration (Parley.ini) -----------------------------------------------------------------------------------
// A key setting is one letter or digit ("G"; its virtual key is the same character); empty = off. Anything else
// keeps the default. One character because asi_status.txt hands PromptTalk to the engine as prompt_key=<char>.
bool ParseKey(std::wstring s, unsigned& vk, std::wstring& name) {
    while (!s.empty() && iswspace(s.back())) s.pop_back();
    while (!s.empty() && iswspace(s.front())) s.erase(s.begin());
    for (wchar_t& c : s) c = (wchar_t)towupper(c);
    if (s.empty()) { vk = 0; name.clear(); return true; }
    if (s.size() == 1 && ((s[0] >= L'A' && s[0] <= L'Z') || (s[0] >= L'0' && s[0] <= L'9'))) {
        vk = s[0];
        name = s;
        return true;
    }
    return false;
}

std::string KeyName(unsigned vk) {
    if ((vk >= 'A' && vk <= 'Z') || (vk >= '0' && vk <= '9')) return std::string(1, (char)vk);
    return vk ? "?" : "";
}

// Creates Parley.ini with the defaults if it is missing and reads it. Returns the names of invalid settings (they
// keep their defaults); they are logged once the log setting is known.
std::wstring LoadConfig() {
    CreateDirectoryW(g_parleyDir.c_str(), nullptr);
    const std::wstring ini = g_parleyDir + L"Parley.ini";
    if (GetFileAttributesW(ini.c_str()) == INVALID_FILE_ATTRIBUTES) WriteWholeFile(ini, kDefaultIni);
    auto get = [&](const wchar_t* section, const wchar_t* key, const wchar_t* def) {
        wchar_t buf[64] = {0};
        GetPrivateProfileStringW(section, key, def, buf, 64, ini.c_str());
        return std::wstring(buf);
    };
    std::wstring invalid, unused;
    if (!ParseKey(get(L"Keys", L"CtrlMenuTalk", L"G"), g_cfg.keyCtrlMenu, unused)) invalid += L" CtrlMenuTalk";
    if (!ParseKey(get(L"Keys", L"QuickTalk", L"T"), g_cfg.keyQuick, unused)) invalid += L" QuickTalk";
    if (!ParseKey(get(L"Keys", L"PromptTalk", L"F"), g_cfg.keyPrompt, g_cfg.promptKeyName)) invalid += L" PromptTalk";
    std::wstring volume = get(L"Audio", L"VoiceVolume", L"1.0");
    std::replace(volume.begin(), volume.end(), L',', L'.');
    wchar_t* end = nullptr;
    const double v = wcstod(volume.c_str(), &end);
    if (end != volume.c_str() && v >= 0) g_cfg.voiceVolume = (float)std::min(v, 10.0);
    else invalid += L" VoiceVolume";
    g_cfg.log = GetPrivateProfileIntW(L"Debug", L"Log", 1, ini.c_str()) != 0;
    return invalid;
}

// ---- game build check -------------------------------------------------------------------------------------------
// File version of the main executable ("1.0.0.3850"), or "" if it has none.
std::string GameBuild() {
    wchar_t exe[MAX_PATH] = {0};
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    DWORD unused = 0;
    const DWORD size = GetFileVersionInfoSizeW(exe, &unused);
    if (!size) return "";
    std::vector<uint8_t> info(size);
    VS_FIXEDFILEINFO* ffi = nullptr;
    UINT len = 0;
    if (!GetFileVersionInfoW(exe, 0, size, info.data()) || !VerQueryValueW(info.data(), L"\\", (void**)&ffi, &len) ||
        !ffi || len < sizeof *ffi)
        return "";
    char v[64];
    snprintf(v, sizeof v, "%u.%u.%u.%u", HIWORD(ffi->dwFileVersionMS), LOWORD(ffi->dwFileVersionMS),
             HIWORD(ffi->dwFileVersionLS), LOWORD(ffi->dwFileVersionLS));
    return v;
}

// Decides g_native and writes data\asi_status.txt for the engine: version, game_build, native, and prompt_key (the
// PromptTalk key, empty if off), which the engine puts in the prompt it sends back ("prompt=<key>|Talk").
void CheckGameBuild() {
    std::string build = GameBuild();
    g_native = build == kSupportedGameBuild;
    if (build.empty()) build = "unknown";
    if (g_native)
        Log(L"game build %hs: native features on", build.c_str());
    else
        Log(L"WARNING: game build %hs is not %hs, the build Parley's native features were made for. They are OFF: "
            L"Ctrl-menu Talk item, native lines, gestures, mouth carriers. The dialogue window, Parley's own prompt and "
            L"voice files still work. Look for a Parley update for this game version.",
            build.c_str(), kSupportedGameBuild);
    char text[160];
    snprintf(text, sizeof text, "version=%s\ngame_build=%s\nnative=%d\nprompt_key=%s\n", kVersion, build.c_str(),
             g_native ? 1 : 0, KeyName(g_cfg.keyPrompt).c_str());
    WriteWholeFile(g_dataDir + L"asi_status.txt", text);
}

// ---- screen.txt / choice.txt --------------------------------------------------------------------------------------
bool ReadScreen() {
    const std::wstring path = g_dataDir + L"screen.txt";
    WIN32_FILE_ATTRIBUTE_DATA at;
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &at)) {
        g_talkArmed = false;
        if (g_screen.open) { g_screen.open = false; return true; }
        return false;
    }
    if (CompareFileTime(&at.ftLastWriteTime, &g_screenTime) == 0) return false;
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return false;
    std::string raw;
    char buf[4096];
    for (size_t n; (n = fread(buf, 1, sizeof buf, f)) > 0;) raw.append(buf, n);
    fclose(f);
    g_screenTime = at.ftLastWriteTime;
    Screen s;
    bool armed = false;
    size_t pos = 0;
    if (raw.size() >= 3 && (unsigned char)raw[0] == 0xEF) pos = 3;   // BOM
    while (pos < raw.size()) {
        size_t end = raw.find('\n', pos);
        if (end == std::string::npos) end = raw.size();
        std::string line = raw.substr(pos, end - pos);
        pos = end + 1;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        const size_t eq = line.find('=');
        if (eq == std::string::npos) continue;
        const std::string k = line.substr(0, eq), v = line.substr(eq + 1);
        if (k == "id") s.id = _atoi64(v.c_str());
        else if (k == "open") s.open = v == "1";
        else if (k == "name") s.name = Utf8ToWide(v);
        else if (k == "text") s.text = Utf8ToWide(v);
        else if (k == "option") s.options.push_back(Utf8ToWide(v));
        else if (k == "prompt") s.prompt = Utf8ToWide(v);
        else if (k == "prompt_name") s.promptName = Utf8ToWide(v);
        else if (k == "talk_armed") armed = v == "1";
        else if (k == "title") {
            const std::wstring w = Utf8ToWide(v);
            size_t a = 0;
            for (size_t b; (b = w.find(L'|', a)) != std::wstring::npos; a = b + 1) s.title.push_back(w.substr(a, b - a));
            if (a < w.size()) s.title.push_back(w.substr(a));
        }
    }
    if (s.id != g_screen.id) g_selection = 0;
    if (s.open && !g_screen.open) g_conversationOpenedAt = GetTickCount();
    g_screen = s;
    g_talkArmed = armed && (g_cfg.keyCtrlMenu || g_cfg.keyQuick);
    if (g_selection >= (int)g_screen.options.size()) g_selection = 0;
    Log(L"screen %lld open=%d options=%d talk_armed=%d", s.id, (int)s.open, (int)s.options.size(), (int)armed);
    return true;
}

void Answer(int option) {
    if (!g_screen.open || g_answeredId == g_screen.id) return;
    char text[64];
    snprintf(text, sizeof text, "id=%lld\noption=%d\n", g_screen.id, option);
    if (!WriteWholeFile(g_dataDir + L"choice.txt", text)) {   // the dialogue stays up: the option can be picked again
        Log(L"choice: screen %lld option %d not written (error %lu)", g_screen.id, option, GetLastError());
        return;
    }
    g_answeredId = g_screen.id;
    Log(L"choice: screen %lld option %d", g_screen.id, option);
}

bool GameReallyInFront() {
    const HWND f = GetForegroundWindow();
    return f && (f == g_gameAtomic.load() || f == g_windowAtomic.load());
}

bool GameInFront() { return g_testMode ? true : GameReallyInFront(); }

const wchar_t* g_hideReason = L"";

bool ShouldShowPrompt() {
    return !g_screen.open && !g_screen.prompt.empty() && g_cfg.keyPrompt && g_game && IsWindow(g_game) &&
           !IsIconic(g_game) && GameInFront();
}

bool ShouldShowDialogue() {
    if (!g_screen.open) { g_hideReason = L"screen closed"; return false; }
    if (g_answeredId == g_screen.id) { g_hideReason = L"already answered"; return false; }
    if (!g_game || !IsWindow(g_game)) { g_hideReason = L"no game window"; return false; }
    if (IsIconic(g_game)) { g_hideReason = L"game minimized"; return false; }
    if (!GameInFront()) { g_hideReason = L"game not in the foreground"; return false; }
    g_hideReason = L"";
    return true;
}

// ---- game window ------------------------------------------------------------------------------------------------
// Crimson Desert's main window has the class "WindowsLauncherClassName". A small splash window exists before it, so
// the choice is re-evaluated every second and the splash is never taken.
struct WindowSearch { HWND best = nullptr; long long area = 0; bool rightClass = false; };

BOOL CALLBACK FindGameWindowProc(HWND h, LPARAM lp) {
    auto* s = reinterpret_cast<WindowSearch*>(lp);
    DWORD pid = 0;
    GetWindowThreadProcessId(h, &pid);
    if (pid != GetCurrentProcessId() || h == g_window || !IsWindowVisible(h) || GetWindow(h, GW_OWNER)) return TRUE;
    RECT r;
    GetClientRect(h, &r);
    const long long area = (long long)(r.right - r.left) * (r.bottom - r.top);
    if (r.right - r.left < 640 || r.bottom - r.top < 360) return TRUE;
    wchar_t cls[64] = {0};
    GetClassNameW(h, cls, 64);
    const bool right = wcscmp(cls, L"WindowsLauncherClassName") == 0;
    if ((right && !s->rightClass) || (right == s->rightClass && area > s->area)) {
        s->best = h;
        s->area = area;
        s->rightClass = right;
    }
    return TRUE;
}

void UpdateGameWindow() {
    WindowSearch s;
    EnumWindows(FindGameWindowProc, reinterpret_cast<LPARAM>(&s));
    if (!s.best || s.best == g_game) return;
    g_game = s.best;
    g_gameAtomic = s.best;
    if (g_window) SetWindowLongPtrW(g_window, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(g_game));
    wchar_t cls[64] = {0};
    GetClassNameW(g_game, cls, 64);
    Log(L"game window: %p (%ls)", g_game, cls);
}

// ---- input ------------------------------------------------------------------------------------------------------
// Parley reads and filters input INSIDE the game's own window procedure (a subclass of the game window): no
// system-wide hook, nothing outside the game is ever touched. Crimson Desert reads the keyboard and the mouse through
// Raw Input (WM_INPUT; it imports GetRawInputData, no GameInput, no DirectInput) and also gets the legacy messages
// (WM_KEYDOWN, WM_CHAR, WM_MOUSEMOVE...). A message Parley takes never reaches the game's procedure (WM_INPUT still goes
// to DefWindowProc, which frees it):
// - the talk keys (CtrlMenuTalk with Ctrl, QuickTalk without) while a pack NPC with the "Talk" item is in range, and
//   PromptTalk while Parley's prompt is on screen: the native action never starts, the engine is asked to talk;
// - while the dialogue is on screen, every key except the Windows and Steam ones (Alt, Tab, Shift, Win, Print Screen,
//   F12, Alt+F4), and the whole mouse, which drives Parley's own cursor.
// A key event arrives twice (raw and legacy): presses are tracked per source and the action of a press is posted once,
// by whichever source sees it first. A RELEASE goes where its press went: a key or button the game saw going down (W
// while walking, the Ctrl of the focus menu) always reaches the game going up, so nothing ever sticks; the release of
// the click that answered the last line is Parley's, although the dialogue is already gone.
// All of this runs on the game's window thread; the worker thread only reads the atomics.
enum { kRaw = 0, kLegacy = 1 };
bool g_swallowed[2][256] = {};   // per source: press taken by Parley, so its release is taken too
bool g_passed[2][256] = {};      // per source: press handed to the game (its auto-repeats are the game's)
bool g_posted[256] = {};         // the action of the current press was posted
bool g_charScan[256] = {};       // legacy presses taken, by scan code: their WM_CHAR is taken too
bool g_rawMouse = false;         // the game gets mouse WM_INPUT: Parley's mouse comes from it
bool g_legacyMouseKnown = false;
POINTS g_legacyMouse{};          // last WM_MOUSEMOVE (only without raw mouse input)
LONG g_absX = LONG_MIN, g_absY = LONG_MIN;   // last absolute raw position (remote desktop, pen tablets)
// Mouse buttons, as RI_MOUSE_BUTTON_n_DOWN flags (each UP flag is its DOWN flag << 1), per source: presses Parley took
// and presses the game got.
const USHORT kButtonDowns = 0x0155;
USHORT g_buttonsTaken[2] = {}, g_buttonsPassed[2] = {};
const wchar_t* const kOldProcProp = L"ParleyOldWndProc";

void ResetKeys() {   // the game window lost the focus: releases will go elsewhere
    memset(g_swallowed, 0, sizeof g_swallowed);
    memset(g_passed, 0, sizeof g_passed);
    memset(g_posted, 0, sizeof g_posted);
    memset(g_charScan, 0, sizeof g_charScan);
    memset(g_buttonsTaken, 0, sizeof g_buttonsTaken);
    memset(g_buttonsPassed, 0, sizeof g_buttonsPassed);
}

// True when the key event is Parley's.
bool FilterKey(int src, unsigned vk, bool down) {
    vk &= 0xFF;
    if (!vk || vk == 0xFF) return false;   // 0xFF: half of an escaped sequence, not a key
    if (!down) {
        g_posted[vk] = false;
        g_passed[src][vk] = false;
        const bool mine = g_swallowed[src][vk];
        g_swallowed[src][vk] = false;
        return mine;
    }
    if (g_swallowed[src][vk]) return true;                 // auto-repeat of a press Parley took
    if (g_passed[src][vk]) return g_visible.load();        // auto-repeat of a press the game has: held silently
    UINT action = 0;
    bool take = false;
    if (GameReallyInFront()) {
        const bool ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
        if (!g_visible.load()) {
            // The data mod's "Talk" item (a clone of the native greeting) in the Ctrl menu / quick prompt, and
            // Parley's own prompt (F kicks in the game).
            if ((g_talkArmed.load() && ((ctrl && vk == g_cfg.keyCtrlMenu) || (!ctrl && vk == g_cfg.keyQuick))) ||
                (g_promptMode.load() && vk == g_cfg.keyPrompt)) {
                take = true;
                action = WM_PARLEY_TALK;
            }
        } else {
            switch (vk) {
                case VK_UP: case VK_DOWN: case 'W': case 'S':
                case VK_RETURN: case 'E': case 'F': case VK_SPACE: case VK_ESCAPE:
                    take = true;
                    action = WM_PARLEY_KEY;
                    break;
                case VK_MENU: case VK_TAB: case VK_LWIN: case VK_RWIN: case VK_SHIFT: case VK_SNAPSHOT: case VK_F12:
                    break;
                case VK_F4:
                    take = (GetAsyncKeyState(VK_MENU) & 0x8000) == 0;   // Alt+F4 still closes the game
                    break;
                default:
                    take = true;   // the dialogue is modal: no other key moves the camera or the character
            }
        }
    }
    if (!take) {
        g_passed[src][vk] = true;
        return false;
    }
    g_swallowed[src][vk] = true;
    if (action && !g_posted[vk]) {
        g_posted[vk] = true;
        PostMessageW(g_windowAtomic.load(), action, vk, 0);
    }
    return true;
}

// Mouse while the dialogue is open: movement drives Parley's cursor (WM_PARLEY_CURSOR with dx, dy), left click
// confirms the option under it (or the selected one), the wheel chooses and right click leaves (like Esc).
void PostCursor(long dx, long dy) {
    if (!dx && !dy) return;
    dx = std::max(-30000L, std::min(30000L, dx));
    dy = std::max(-30000L, std::min(30000L, dy));
    PostMessageW(g_windowAtomic.load(), WM_PARLEY_CURSOR, 0, MAKELPARAM((short)dx, (short)dy));
}

void PostButtons(bool left, bool right, int wheel) {
    const HWND win = g_windowAtomic.load();
    if (left) PostMessageW(win, WM_PARLEY_CLICK, 0, 0);
    if (right) PostMessageW(win, WM_PARLEY_KEY, VK_ESCAPE, 0);
    if (wheel) PostMessageW(win, WM_PARLEY_KEY, wheel > 0 ? VK_UP : VK_DOWN, 0);
}

// True when the raw event is Parley's.
bool FilterRawInput(WPARAM wp, LPARAM lp) {
    if (GET_RAWINPUT_CODE_WPARAM(wp) != RIM_INPUT) return false;   // background input (RIDEV_INPUTSINK) is the game's
    const HRAWINPUT handle = reinterpret_cast<HRAWINPUT>(lp);
    RAWINPUTHEADER header;
    UINT size = sizeof header;
    if (GetRawInputData(handle, RID_HEADER, &header, &size, sizeof(RAWINPUTHEADER)) != sizeof header) return false;
    if (header.dwType != RIM_TYPEKEYBOARD && header.dwType != RIM_TYPEMOUSE) return false;   // controllers: the game's
    RAWINPUT in;
    size = sizeof in;
    if (GetRawInputData(handle, RID_INPUT, &in, &size, sizeof(RAWINPUTHEADER)) == (UINT)-1) return false;
    if (in.header.dwType == RIM_TYPEKEYBOARD)
        return FilterKey(kRaw, in.data.keyboard.VKey, !(in.data.keyboard.Flags & RI_KEY_BREAK));
    g_rawMouse = true;
    const RAWMOUSE& m = in.data.mouse;
    long dx = m.lLastX, dy = m.lLastY;
    if (m.usFlags & MOUSE_MOVE_ABSOLUTE) {   // 0..65535 over the screen or the whole desktop
        const bool virt = (m.usFlags & MOUSE_VIRTUAL_DESKTOP) != 0;
        const LONG x = (virt ? GetSystemMetrics(SM_XVIRTUALSCREEN) : 0) +
                       MulDiv(m.lLastX, GetSystemMetrics(virt ? SM_CXVIRTUALSCREEN : SM_CXSCREEN), 65535);
        const LONG y = (virt ? GetSystemMetrics(SM_YVIRTUALSCREEN) : 0) +
                       MulDiv(m.lLastY, GetSystemMetrics(virt ? SM_CYVIRTUALSCREEN : SM_CYSCREEN), 65535);
        dx = g_absX == LONG_MIN ? 0 : x - g_absX;
        dy = g_absY == LONG_MIN ? 0 : y - g_absY;
        g_absX = x;
        g_absY = y;
    }
    const USHORT b = m.usButtonFlags, downs = b & kButtonDowns, ups = (b >> 1) & kButtonDowns;
    const USHORT takenUps = ups & g_buttonsTaken[kRaw], passedUps = ups & g_buttonsPassed[kRaw];
    g_buttonsTaken[kRaw] &= ~ups;
    g_buttonsPassed[kRaw] &= ~ups;
    // Closed, or a button the game holds goes up: the game's, except a lone release of a press Parley took.
    if (!g_visible.load() || passedUps) {
        if (!g_visible.load() && takenUps && !passedUps && !downs && !dx && !dy && !(b & ~(takenUps << 1))) return true;
        g_buttonsPassed[kRaw] |= downs;
        return false;
    }
    g_buttonsTaken[kRaw] |= downs;
    PostCursor(dx, dy);
    PostButtons((b & RI_MOUSE_LEFT_BUTTON_DOWN) != 0, (b & RI_MOUSE_RIGHT_BUTTON_DOWN) != 0,
                (b & RI_MOUSE_WHEEL) ? (short)m.usButtonData : 0);
    return true;
}

// The button of a legacy mouse message, as a RI_MOUSE_BUTTON_n_DOWN flag (0 = no button).
USHORT LegacyButton(UINT m, WPARAM wp, bool& down) {
    down = m == WM_LBUTTONDOWN || m == WM_LBUTTONDBLCLK || m == WM_RBUTTONDOWN || m == WM_RBUTTONDBLCLK ||
           m == WM_MBUTTONDOWN || m == WM_MBUTTONDBLCLK || m == WM_XBUTTONDOWN || m == WM_XBUTTONDBLCLK;
    switch (m) {
        case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: case WM_LBUTTONUP: return RI_MOUSE_BUTTON_1_DOWN;
        case WM_RBUTTONDOWN: case WM_RBUTTONDBLCLK: case WM_RBUTTONUP: return RI_MOUSE_BUTTON_2_DOWN;
        case WM_MBUTTONDOWN: case WM_MBUTTONDBLCLK: case WM_MBUTTONUP: return RI_MOUSE_BUTTON_3_DOWN;
        case WM_XBUTTONDOWN: case WM_XBUTTONDBLCLK: case WM_XBUTTONUP:
            return GET_XBUTTON_WPARAM(wp) == XBUTTON1 ? RI_MOUSE_BUTTON_4_DOWN : RI_MOUSE_BUTTON_5_DOWN;
    }
    return 0;
}

// Only when the window gets no raw mouse input (the out-of-game test host without raw input): legacy messages.
void LegacyMouse(UINT m, WPARAM wp, LPARAM lp) {
    if (m == WM_MOUSEMOVE) {
        const POINTS p = MAKEPOINTS(lp);
        if (g_legacyMouseKnown) PostCursor(p.x - g_legacyMouse.x, p.y - g_legacyMouse.y);
        g_legacyMouse = p;
        g_legacyMouseKnown = true;
    } else if (m == WM_LBUTTONDOWN || m == WM_RBUTTONDOWN || m == WM_MOUSEWHEEL) {
        PostButtons(m == WM_LBUTTONDOWN, m == WM_RBUTTONDOWN, m == WM_MOUSEWHEEL ? GET_WHEEL_DELTA_WPARAM(wp) : 0);
    }
}

LRESULT CALLBACK GameWindowSubclass(HWND h, UINT m, WPARAM wp, LPARAM lp) {
    const WNDPROC old = reinterpret_cast<WNDPROC>(GetPropW(h, kOldProcProp));
    if (!g_windowAtomic.load()) return old ? CallWindowProcW(old, h, m, wp, lp) : DefWindowProcW(h, m, wp, lp);
    switch (m) {
        case WM_INPUT:
            if (FilterRawInput(wp, lp)) return DefWindowProcW(h, m, wp, lp);
            break;
        case WM_KEYDOWN: case WM_SYSKEYDOWN: case WM_KEYUP: case WM_SYSKEYUP: {
            const bool down = m == WM_KEYDOWN || m == WM_SYSKEYDOWN;
            const unsigned scan = (unsigned)(lp >> 16) & 0xFF;
            const bool mine = FilterKey(kLegacy, (unsigned)wp, down);
            g_charScan[scan] = mine && down;
            if (mine) return 0;
            break;
        }
        case WM_CHAR: case WM_SYSCHAR: case WM_DEADCHAR: case WM_SYSDEADCHAR:
            if (g_visible.load() || g_charScan[(lp >> 16) & 0xFF]) return 0;
            break;
        case WM_KILLFOCUS:
            ResetKeys();
            break;
        case WM_ACTIVATEAPP:
            if (!wp) ResetKeys();
            break;
        default: {
            // The game also re-centres the cursor every frame (SetCursorPos: WM_MOUSEMOVE, no raw input); while the
            // dialogue is open none of it reaches the game.
            if (!((m >= WM_MOUSEFIRST && m <= WM_MOUSELAST) || m == WM_NCMOUSEMOVE)) break;
            bool down = false;
            const USHORT button = LegacyButton(m, wp, down);
            if (button && !down) {   // a release goes where its press went
                const bool taken = (g_buttonsTaken[kLegacy] & button) != 0, passed = (g_buttonsPassed[kLegacy] & button) != 0;
                g_buttonsTaken[kLegacy] &= ~button;
                g_buttonsPassed[kLegacy] &= ~button;
                if (taken) return 0;
                if (passed) break;
            }
            if (g_visible.load()) {
                if (down) g_buttonsTaken[kLegacy] |= button;
                if (!g_rawMouse) LegacyMouse(m, wp, lp);
                return 0;
            }
            if (down) g_buttonsPassed[kLegacy] |= button;
        }
    }
    return old ? CallWindowProcW(old, h, m, wp, lp) : DefWindowProcW(h, m, wp, lp);
}

void SubclassWindow(HWND h, const wchar_t* what) {
    if (!h || GetPropW(h, kOldProcProp)) return;
    const LONG_PTR old = GetWindowLongPtrW(h, GWLP_WNDPROC);
    if (!old) return;
    SetPropW(h, kOldProcProp, reinterpret_cast<HANDLE>(old));
    SetWindowLongPtrW(h, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(GameWindowSubclass));
    Log(L"%ls %p subclassed: Parley reads its keys and mouse there", what, h);
}

// The game's raw input normally follows the focus (target window none), i.e. the game window. If it names another
// window of this process as the target, that window gets the same filter. Logged once per change.
UINT g_rawDeviceCount = 0;

void CheckRawInputTargets() {
    UINT n = 0;
    if (GetRegisteredRawInputDevices(nullptr, &n, sizeof(RAWINPUTDEVICE)) == (UINT)-1 || n == g_rawDeviceCount) return;
    std::vector<RAWINPUTDEVICE> devices(n);
    if (!n || GetRegisteredRawInputDevices(devices.data(), &n, sizeof(RAWINPUTDEVICE)) == (UINT)-1) return;
    g_rawDeviceCount = n;
    for (UINT i = 0; i < n; i++) {
        const RAWINPUTDEVICE& d = devices[i];
        Log(L"raw input: usage %u/%u flags 0x%lx target %p", d.usUsagePage, d.usUsage, d.dwFlags, d.hwndTarget);
        DWORD pid = 0;
        if (d.hwndTarget && d.hwndTarget != g_game && GetWindowThreadProcessId(d.hwndTarget, &pid) &&
            pid == GetCurrentProcessId())
            SubclassWindow(d.hwndTarget, L"raw input window");
    }
}

// ---- drawing ----------------------------------------------------------------------------------------------------
void SaveScreenshot(int w, int h);

void ReleaseSurface() {
    if (g_rt) { g_rt->Release(); g_rt = nullptr; }
    if (g_dib) { DeleteObject(g_dib); g_dib = nullptr; }
    if (g_memDC) { DeleteDC(g_memDC); g_memDC = nullptr; }
}

bool PrepareSurface(int w, int h) {
    if (g_rt && w == g_w && h == g_h) return true;
    ReleaseSurface();
    g_w = w;
    g_h = h;
    BITMAPINFO bi{};
    bi.bmiHeader.biSize = sizeof bi.bmiHeader;
    bi.bmiHeader.biWidth = w;
    bi.bmiHeader.biHeight = -h;
    bi.bmiHeader.biPlanes = 1;
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    HDC screen = GetDC(nullptr);
    g_memDC = CreateCompatibleDC(screen);
    ReleaseDC(nullptr, screen);
    g_dib = CreateDIBSection(g_memDC, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!g_dib) return false;
    SelectObject(g_memDC, g_dib);
    const D2D1_RENDER_TARGET_PROPERTIES p = D2D1::RenderTargetProperties(D2D1_RENDER_TARGET_TYPE_DEFAULT,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
    if (FAILED(g_d2d->CreateDCRenderTarget(&p, &g_rt))) return false;
    const RECT r{0, 0, w, h};
    return SUCCEEDED(g_rt->BindDC(g_memDC, &r));
}

// Copies the drawn surface onto the layered window, over the game's client area.
void Present(POINT origin, int w, int h) {
    POINT src{0, 0};
    SIZE size{w, h};
    BLENDFUNCTION bf{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
    UpdateLayeredWindow(g_window, nullptr, &origin, &size, g_memDC, &src, 0, &bf, ULW_ALPHA);
}

void DrawLabel(const std::wstring& s, IDWriteTextFormat* fmt, D2D1_RECT_F r, D2D1_COLOR_F color, bool shadow = true) {
    ID2D1SolidColorBrush* b = nullptr;
    if (shadow) {
        g_rt->CreateSolidColorBrush(D2D1::ColorF(0, 0, 0, 0.85f * color.a), &b);
        const D2D1_RECT_F s1{r.left + 1.5f, r.top + 1.5f, r.right + 1.5f, r.bottom + 1.5f};
        g_rt->DrawText(s.c_str(), (UINT32)s.size(), fmt, s1, b);
        b->Release();
    }
    g_rt->CreateSolidColorBrush(color, &b);
    g_rt->DrawText(s.c_str(), (UINT32)s.size(), fmt, r, b);
    b->Release();
}

ID2D1SolidColorBrush* SolidBrush(D2D1_COLOR_F c) {
    ID2D1SolidColorBrush* b = nullptr;
    g_rt->CreateSolidColorBrush(c, &b);
    return b;
}

float TextWidth(const std::wstring& s, IDWriteTextFormat* fmt) {
    IDWriteTextLayout* l = nullptr;
    if (FAILED(g_dw->CreateTextLayout(s.c_str(), (UINT32)s.size(), fmt, 10000, 1000, &l))) return 0;
    DWRITE_TEXT_METRICS m;
    l->GetMetrics(&m);
    l->Release();
    return m.widthIncludingTrailingWhitespace;
}

// Dark band that fades out at both ends (behind the bottom-centre prompt).
void FadedBand(float x0, float x1, float y0, float y1, float alpha) {
    ID2D1GradientStopCollection* stops = nullptr;
    D2D1_GRADIENT_STOP p[4] = {{0.0f, D2D1::ColorF(0, 0, 0, 0)}, {0.18f, D2D1::ColorF(0, 0, 0, alpha)},
                               {0.82f, D2D1::ColorF(0, 0, 0, alpha)}, {1.0f, D2D1::ColorF(0, 0, 0, 0)}};
    g_rt->CreateGradientStopCollection(p, 4, &stops);
    ID2D1LinearGradientBrush* g = nullptr;
    g_rt->CreateLinearGradientBrush(D2D1::LinearGradientBrushProperties(D2D1::Point2F(x0, 0), D2D1::Point2F(x1, 0)), stops, &g);
    g_rt->FillRectangle(D2D1::RectF(x0, y0, x1, y1), g);
    g->Release();
    stops->Release();
}

// Draws "[key] action" right to left, starting at x (x ends up left of it).
void KeyHint(const wchar_t* key, const wchar_t* action, float& x, float y, float s) {
    const float wa = TextWidth(action, g_fmtKey), wk = TextWidth(key, g_fmtKey);
    x -= wa;
    DrawLabel(action, g_fmtKey, D2D1::RectF(x, y, x + wa + 4, y + 24 * s), D2D1::ColorF(0.88f, 0.86f, 0.82f, 1));
    x -= 8 * s + wk + 10 * s;
    ID2D1SolidColorBrush* b = SolidBrush(D2D1::ColorF(0.80f, 0.80f, 0.80f, 0.92f));
    g_rt->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(x, y + 1 * s, x + wk + 10 * s, y + 21 * s), 2 * s, 2 * s), b);
    b->Release();
    DrawLabel(key, g_fmtKey, D2D1::RectF(x + 5 * s, y, x + wk + 8 * s, y + 24 * s), D2D1::ColorF(0.10f, 0.10f, 0.10f, 1), false);
    x -= 26 * s;
}

// Linear gradient from transparent at a to black with `alpha` at b, filling r.
void Gradient(D2D1_POINT_2F a, D2D1_POINT_2F b, D2D1_RECT_F r, float alpha) {
    ID2D1GradientStopCollection* stops = nullptr;
    D2D1_GRADIENT_STOP p[2] = {{0.0f, D2D1::ColorF(0, 0, 0, 0.0f)}, {1.0f, D2D1::ColorF(0, 0, 0, alpha)}};
    g_rt->CreateGradientStopCollection(p, 2, &stops);
    ID2D1LinearGradientBrush* g = nullptr;
    g_rt->CreateLinearGradientBrush(D2D1::LinearGradientBrushProperties(a, b), stops, &g);
    g_rt->FillRectangle(r, g);
    g->Release();
    stops->Release();
}

// Skyrim-like layout: the subtitle at the bottom (name in gold, line in white, centred, over a dark gradient) and
// the options in a column on the right, vertically centred over a gradient; the selected one is white with a gold
// tick beside it, the others grey. Parley's own gold cursor follows the mouse without turning the game camera.
// Measurements were tuned against game screenshots at 1080p and scale with the window height.
float g_cursorX = -1, g_cursorY = -1;   // Parley's cursor, in game client coordinates; -1 = mouse not moved yet

void DrawDialogue() {
    RECT cli;
    GetClientRect(g_game, &cli);
    POINT origin{0, 0};
    ClientToScreen(g_game, &origin);
    const int w = cli.right - cli.left, h = cli.bottom - cli.top;
    if (w <= 0 || h <= 0 || !PrepareSurface(w, h)) return;
    const float s = h / 1080.0f;
    g_rt->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
    g_rt->BeginDraw();
    g_rt->Clear(D2D1::ColorF(0, 0, 0, 0));
    g_optionRects.clear();

    // Subtitle: a dark band rising from the bottom edge; name and line centred.
    Gradient(D2D1::Point2F(0, h * 0.62f), D2D1::Point2F(0, (float)h), D2D1::RectF(0, h * 0.62f, (float)w, (float)h), 0.72f);
    const float subW = w * 0.56f, subX = (w - subW) / 2;
    if (!g_screen.name.empty())
        DrawLabel(g_screen.name, g_fmtName, D2D1::RectF(subX, h - 250 * s, subX + subW, h - 214 * s), D2D1::ColorF(0.86f, 0.78f, 0.60f, 1));
    DrawLabel(g_screen.text, g_fmtSubtitle, D2D1::RectF(subX, h - 210 * s, subX + subW, h - 80 * s), D2D1::ColorF(0.96f, 0.95f, 0.92f, 1));

    // Options: a column on the right, vertically centred.
    const float colW = 520 * s, rowH = 46 * s;
    const float x = w - colW - 90 * s;
    const float total = rowH * g_screen.options.size();
    float y = h * 0.5f - total / 2;
    Gradient(D2D1::Point2F(x - 160 * s, 0), D2D1::Point2F(x + 120 * s, 0),
             D2D1::RectF(x - 160 * s, y - 40 * s, (float)w, y + total + 40 * s), 0.55f);
    for (size_t i = 0; i < g_screen.options.size(); i++) {
        const D2D1_RECT_F r = D2D1::RectF(x, y, x + colW, y + rowH);
        g_optionRects.push_back(r);
        const bool selected = (int)i == g_selection;
        if (selected) {
            ID2D1SolidColorBrush* tick = SolidBrush(D2D1::ColorF(0.86f, 0.78f, 0.60f, 0.9f));
            g_rt->FillRectangle(D2D1::RectF(x - 18 * s, y + rowH * 0.3f, x - 14 * s, y + rowH * 0.7f), tick);
            tick->Release();
        }
        DrawLabel(g_screen.options[i], g_fmtOption, D2D1::RectF(x, y + 6 * s, x + colW, y + rowH),
                  selected ? D2D1::ColorF(1, 1, 1, 1) : D2D1::ColorF(0.72f, 0.70f, 0.66f, 0.92f));
        y += rowH;
    }

    // Parley's cursor (only once the mouse moved during this conversation).
    if (g_cursorX >= 0) {
        const float cx = g_cursorX, cy = g_cursorY, t = 22 * s;
        ID2D1PathGeometry* arrow = nullptr;
        g_d2d->CreatePathGeometry(&arrow);
        ID2D1GeometrySink* sink = nullptr;
        arrow->Open(&sink);
        sink->BeginFigure(D2D1::Point2F(cx, cy), D2D1_FIGURE_BEGIN_FILLED);
        D2D1_POINT_2F pts[3] = {D2D1::Point2F(cx + t * 0.25f, cy + t), D2D1::Point2F(cx + t * 0.42f, cy + t * 0.58f),
                                D2D1::Point2F(cx + t * 0.80f, cy + t * 0.62f)};
        sink->AddLines(pts, 3);
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        sink->Release();
        ID2D1SolidColorBrush* fill = SolidBrush(D2D1::ColorF(0.86f, 0.78f, 0.60f, 0.95f));
        ID2D1SolidColorBrush* edge = SolidBrush(D2D1::ColorF(0.08f, 0.06f, 0.04f, 0.9f));
        g_rt->FillGeometry(arrow, fill);
        g_rt->DrawGeometry(arrow, edge, 1.2f * s);
        fill->Release();
        edge->Release();
        arrow->Release();
    }

    g_rt->EndDraw();
    Present(origin, w, h);
    if (g_testMode && g_shotTaken != g_screen.id * 100 + g_selection) {
        g_shotTaken = g_screen.id * 100 + g_selection;
        SaveScreenshot(w, h);
    }
}

// Parley's prompt pinned to the NPC, like the game's own "Interact" (circle, name, [key] action). The engine writes
// the NPC's chest point on screen to prompt_pos.txt ("x,y,visible", 0..1) ten times per second; here it is smoothed
// every frame. Without the file the prompt sits at the bottom centre.
FILETIME g_promptPosTime{};
float g_promptTargetX = -1, g_promptTargetY = -1, g_promptX = -1, g_promptY = -1;
bool g_promptOnScreen = false, g_promptHasPos = false;

void ReadPromptPos() {
    const std::wstring path = g_dataDir + L"prompt_pos.txt";
    WIN32_FILE_ATTRIBUTE_DATA at;
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &at)) { g_promptHasPos = false; return; }
    if (CompareFileTime(&at.ftLastWriteTime, &g_promptPosTime) == 0) return;
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return;
    float x, y;
    int v;
    if (fscanf(f, "%f,%f,%d", &x, &y, &v) == 3) {
        g_promptTargetX = x;
        g_promptTargetY = y;
        g_promptOnScreen = v != 0;
        g_promptHasPos = true;
        g_promptPosTime = at.ftLastWriteTime;
    }
    fclose(f);
}

void DrawPrompt() {
    RECT cli;
    GetClientRect(g_game, &cli);
    POINT origin{0, 0};
    ClientToScreen(g_game, &origin);
    const int w = cli.right - cli.left, h = cli.bottom - cli.top;
    if (w <= 0 || h <= 0 || !PrepareSurface(w, h)) return;
    const float s = h / 900.0f;
    // The key drawn is the one that works (PromptTalk); the key part of "Key|Action" is ignored.
    const std::wstring key = g_cfg.promptKeyName;
    std::wstring action = g_screen.prompt;
    const size_t bar = action.find(L'|');
    if (bar != std::wstring::npos) action = action.substr(bar + 1);
    ReadPromptPos();
    g_rt->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
    g_rt->BeginDraw();
    g_rt->Clear(D2D1::ColorF(0, 0, 0, 0));
    if (g_promptHasPos && g_promptOnScreen) {
        const float tx = g_promptTargetX * w, ty = g_promptTargetY * h;
        if (g_promptX < 0 || fabsf(tx - g_promptX) > w * 0.25f) { g_promptX = tx; g_promptY = ty; }   // big jump: no drag
        g_promptX += (tx - g_promptX) * 0.30f;
        g_promptY += (ty - g_promptY) * 0.30f;
        const float x = g_promptX, y = g_promptY;
        // target circle (teal, like the game's)
        ID2D1SolidColorBrush* ring = SolidBrush(D2D1::ColorF(0.55f, 0.86f, 0.74f, 0.95f));
        g_rt->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(x, y), 7 * s, 7 * s), ring, 1.6f * s);
        g_rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(x, y), 2.2f * s, 2.2f * s), ring);
        ring->Release();
        // name
        const float yn = y + 11 * s;
        if (!g_screen.promptName.empty())
            DrawLabel(g_screen.promptName, g_fmtPromptName, D2D1::RectF(x - 150 * s, yn, x + 150 * s, yn + 22 * s), D2D1::ColorF(1, 1, 1, 1));
        // [key] action
        const float wk = TextWidth(key, g_fmtKey), wa = TextWidth(action, g_fmtKey);
        const float box = wk + 10 * s, total = box + 7 * s + wa, ya = yn + 25 * s;
        const float x0 = x - total / 2;
        ID2D1SolidColorBrush* fill = SolidBrush(D2D1::ColorF(0.12f, 0.12f, 0.12f, 0.75f));
        ID2D1SolidColorBrush* edge = SolidBrush(D2D1::ColorF(0.78f, 0.78f, 0.78f, 0.85f));
        const D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(x0, ya + 1 * s, x0 + box, ya + 21 * s), 2 * s, 2 * s);
        g_rt->FillRoundedRectangle(rr, fill);
        g_rt->DrawRoundedRectangle(rr, edge, 1.0f * s);
        fill->Release();
        edge->Release();
        DrawLabel(key, g_fmtKey, D2D1::RectF(x0 + 5 * s, ya, x0 + box, ya + 24 * s), D2D1::ColorF(0.92f, 0.92f, 0.92f, 1), false);
        DrawLabel(action, g_fmtKey, D2D1::RectF(x0 + box + 7 * s, ya, x0 + total + 6, ya + 24 * s), D2D1::ColorF(0.86f, 0.85f, 0.82f, 0.95f));
    } else if (!g_promptHasPos) {
        // no position from the engine: prompt at the bottom centre
        const float wa = TextWidth(action, g_fmtSubtitle), wk = TextWidth(key, g_fmtKey);
        const float total = wk + 10 * s + 12 * s + wa, y = 700 * s;
        FadedBand(w / 2.0f - total / 2 - 60 * s, w / 2.0f + total / 2 + 60 * s, y - 6 * s, y + 30 * s, 0.5f);
        float x = (w - total) / 2.0f + wk + 18 * s;
        KeyHint(key.c_str(), L"", x, y + 3 * s, s);
        x = (w - total) / 2.0f + wk + 10 * s + 12 * s;
        DrawLabel(action, g_fmtSubtitle, D2D1::RectF(x, y, x + wa + 4, y + 28 * s), D2D1::ColorF(0.97f, 0.96f, 0.93f, 1));
    }
    g_rt->EndDraw();
    Present(origin, w, h);
    if (g_testMode && g_shotTaken != -7) {
        g_shotTaken = -7;
        SaveScreenshot(w, h);
    }
}

// Test mode: saves the drawn image (premultiplied BGRA) as data\screen.bmp over grey, and as screen32.bmp with
// straight alpha (to lay over a game screenshot).
void SaveScreenshot(int w, int h) {
    BITMAP bm;
    GetObject(g_dib, sizeof bm, &bm);
    const unsigned char* px = static_cast<const unsigned char*>(bm.bmBits);
    std::vector<unsigned char> rgb((size_t)w * h * 3);
    for (int i = 0; i < w * h; i++) {
        const unsigned a = px[i * 4 + 3];
        for (int c = 0; c < 3; c++) rgb[i * 3 + c] = (unsigned char)(px[i * 4 + c] + (90 * (255 - a)) / 255);
    }
    BITMAPFILEHEADER fh{};
    BITMAPINFOHEADER ih{};
    ih.biSize = sizeof ih;
    ih.biWidth = w;
    ih.biHeight = -h;
    ih.biPlanes = 1;
    ih.biBitCount = 24;
    const int stride = (w * 3 + 3) & ~3;
    fh.bfType = 0x4D42;
    fh.bfOffBits = sizeof fh + sizeof ih;
    fh.bfSize = fh.bfOffBits + stride * h;
    FILE* f = _wfopen((g_dataDir + L"screen.bmp").c_str(), L"wb");
    if (!f) return;
    fwrite(&fh, sizeof fh, 1, f);
    fwrite(&ih, sizeof ih, 1, f);
    const std::vector<unsigned char> pad(stride - w * 3, 0);
    for (int y = 0; y < h; y++) {
        fwrite(&rgb[(size_t)y * w * 3], 1, w * 3, f);
        fwrite(pad.data(), 1, pad.size(), f);
    }
    fclose(f);
    std::vector<unsigned char> bgra((size_t)w * h * 4);
    for (int i = 0; i < w * h; i++) {
        const unsigned a = px[i * 4 + 3];
        for (int c = 0; c < 3; c++) bgra[i * 4 + c] = a ? (unsigned char)std::min(255u, px[i * 4 + c] * 255u / a) : 0;
        bgra[i * 4 + 3] = (unsigned char)a;
    }
    BITMAPV4HEADER v4{};
    v4.bV4Size = sizeof v4;
    v4.bV4Width = w;
    v4.bV4Height = -h;
    v4.bV4Planes = 1;
    v4.bV4BitCount = 32;
    v4.bV4V4Compression = BI_BITFIELDS;
    v4.bV4RedMask = 0x00FF0000;
    v4.bV4GreenMask = 0x0000FF00;
    v4.bV4BlueMask = 0x000000FF;
    v4.bV4AlphaMask = 0xFF000000;
    v4.bV4CSType = 0x73524742;   // 'sRGB'
    BITMAPFILEHEADER f2{};
    f2.bfType = 0x4D42;
    f2.bfOffBits = sizeof f2 + sizeof v4;
    f2.bfSize = f2.bfOffBits + (DWORD)bgra.size();
    FILE* g = _wfopen((g_dataDir + L"screen32.bmp").c_str(), L"wb");
    if (!g) return;
    fwrite(&f2, sizeof f2, 1, g);
    fwrite(&v4, sizeof v4, 1, g);
    fwrite(bgra.data(), 1, bgra.size(), g);
    fclose(g);
}

void CreateTextFormats(float scale) {
    // scale is height/1080; the font sizes below use a height/900 base.
    const float s = scale * 1080.0f / 900.0f;
    IDWriteTextFormat** all[] = {&g_fmtName, &g_fmtOption, &g_fmtSubtitle, &g_fmtKey, &g_fmtPromptName};
    for (auto* f : all)
        if (*f) { (*f)->Release(); *f = nullptr; }
    auto make = [&](IDWriteTextFormat** f, float size, DWRITE_FONT_WEIGHT weight, DWRITE_TEXT_ALIGNMENT align) {
        g_dw->CreateTextFormat(L"Georgia", nullptr, weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size * s,
                               L"en-us", f);
        (*f)->SetTextAlignment(align);
        (*f)->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
    };
    // Skyrim-like sizes (1080p name 24, line 30, options 27, converted to the 900 base)
    make(&g_fmtName, 20.0f, DWRITE_FONT_WEIGHT_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER);
    make(&g_fmtOption, 22.5f, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_TEXT_ALIGNMENT_LEADING);
    make(&g_fmtSubtitle, 25.0f, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_TEXT_ALIGNMENT_CENTER);
    make(&g_fmtKey, 15.0f, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_TEXT_ALIGNMENT_LEADING);
    make(&g_fmtPromptName, 22.5f, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_TEXT_ALIGNMENT_CENTER);   // option font, centred
    g_fmtSubtitle->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
}

void HandleKey(UINT vk) {
    const int n = (int)g_screen.options.size();
    if (vk == VK_ESCAPE) { Answer(0); return; }
    const bool confirm = vk == VK_RETURN || vk == 'E' || vk == 'F' || vk == VK_SPACE;
    if (confirm && ConfirmGuarded()) { Log(L"confirm key ignored: the conversation just opened"); return; }
    if (n == 0) {
        if (vk == VK_RETURN || vk == 'E' || vk == 'F' || vk == VK_SPACE) Answer(0);
        return;
    }
    if (vk == VK_UP || vk == 'W') g_selection = (g_selection + n - 1) % n;
    else if (vk == VK_DOWN || vk == 'S') g_selection = (g_selection + 1) % n;
    else Answer(g_selection + 1);
}

LONG g_lastMouseLParam = -1;   // position of the last WM_MOUSEMOVE; -1 right after the dialogue opens

int OptionAt(LPARAM lp) {
    const float mx = (float)(short)LOWORD(lp), my = (float)(short)HIWORD(lp);
    for (size_t i = 0; i < g_optionRects.size(); i++) {
        const auto& r = g_optionRects[i];
        if (mx >= r.left - 30 && mx <= r.right && my >= r.top && my <= r.bottom) return (int)i;
    }
    return -1;
}

LRESULT CALLBACK WindowProc(HWND h, UINT m, WPARAM wp, LPARAM lp) {
    switch (m) {
        case WM_PARLEY_KEY: HandleKey((UINT)wp); return 0;
        case WM_PARLEY_CURSOR: {
            RECT cli;
            GetClientRect(g_game, &cli);
            if (g_cursorX < 0) { g_cursorX = cli.right * 0.5f; g_cursorY = cli.bottom * 0.5f; }
            g_cursorX = std::max(0.0f, std::min((float)cli.right - 1, g_cursorX + (short)LOWORD(lp)));
            g_cursorY = std::max(0.0f, std::min((float)cli.bottom - 1, g_cursorY + (short)HIWORD(lp)));
            const int i = OptionAt(MAKELPARAM((int)g_cursorX, (int)g_cursorY));
            if (i >= 0) g_selection = i;
            return 0;
        }
        case WM_PARLEY_CLICK: {
            if (ConfirmGuarded()) return 0;
            const int i = g_cursorX >= 0 ? OptionAt(MAKELPARAM((int)g_cursorX, (int)g_cursorY)) : -1;
            if (i >= 0) Answer(i + 1);
            else if (g_cursorX < 0) HandleKey(VK_RETURN);   // mouse not moved yet: confirm the selected option
            return 0;
        }
        case WM_PARLEY_TALK: {
            // Ask the engine for a conversation; it checks focus and distance before opening one.
            const std::string key = KeyName((unsigned)wp);
            if (WriteWholeFile(g_dataDir + L"talk_key.txt", key + "\n"))
                Log(L"talk key %hs swallowed: conversation requested", key.c_str());
            else
                Log(L"talk key %hs swallowed, but talk_key.txt not written (error %lu)", key.c_str(), GetLastError());
            return 0;
        }
        case WM_MOUSEMOVE: {
            // Only a real movement selects: a cursor that was already resting there when the dialogue opened doesn't.
            if (g_lastMouseLParam != -1 && g_lastMouseLParam != (LONG)lp) {
                const int i = OptionAt(lp);
                if (i >= 0) g_selection = i;
            }
            g_lastMouseLParam = (LONG)lp;
            return 0;
        }
        case WM_LBUTTONDOWN: {
            const int i = OptionAt(lp);
            if (i >= 0) Answer(i + 1);
            return 0;
        }
        case WM_MOUSEACTIVATE: return MA_NOACTIVATE;   // never take the focus from the game
    }
    return DefWindowProcW(h, m, wp, lp);
}

// ---- mouth carriers: native lines used only for their face animation ---------------------------------------------
// While a pack WAV plays (voice.txt), Parley moves the NPC's mouth by requesting native "carrier" lines (by default
// Hello, repeated) and muting the NPC's Wwise sound object, so only the face animation remains. "Parley - Base" gives
// every variant of those lines, for every voice, a face animation (.paa, borrowed when missing) and blanks their
// text: the subtitle must stay on, without it the face does not animate. (Thank was dropped: NPCs refuse it while
// a conversation is open.)
// The sound object is found by position the first time (Elowen: 100009 in two sessions; it is NOT the actor key) and
// remembered per actor; failing that, it is the first object near the NPC that starts playing after the request.
// Silencing = output bus volume 0 for each listener + clear the aux sends, and the sends are cleared again every tick
// while the mouth is active (the game restores them; with the volume alone the reverb was still audible). A carrier
// type the NPC does not say within 1.2 s is skipped for the rest of the line (Elowen refused Thank in conversations).
struct Mouth {
    bool active = false;
    uintptr_t actor = 0;
    uint64_t object = 0;
    std::vector<uint16_t> types;                     // carriers in order (the last one repeats)
    size_t next = 0;
    uint16_t currentType = 0;
    std::set<uint16_t> refused;                      // types the NPC did not say during this line
    std::set<std::pair<uint64_t, uint32_t>> before;  // (object, playing id) already playing before the request
    std::vector<uint32_t> fresh;                     // new playing ids on the object = the carrier's native voice
    DWORD start = 0, requestedAt = 0, voiceAt = 0, minEnd = 0;
    double pos[3] = {0, 0, 0};
    bool hasPos = false;
};
// A carrier starts 15-110 ms after the request; one that has not started after this long was refused (it happens
// to a Hello asked right after another) and is asked again, so the mouth does not stay still for long.
constexpr unsigned kCarrierWaitMs = 500;
Mouth g_mouth;
std::map<uintptr_t, uint64_t> g_soundObjectOfActor;

// Silence of the carrier's sound object, applied again on every tick (every 10 ms while the mouth is active): output
// bus volume 0 (dry path), aux sends cleared (the game puts the room reverb back at any time; between two clears the
// muted voice leaked faintly through it, 2026-12-06) and full occlusion (Wwise applies it to the dry path and the
// sends alike). mute=false gives the sound back.
void SilenceObject(uint64_t object, bool mute, bool logFailure = true) {
    if (!object) return;
    const int n = wwise::SetVolume(object, mute ? 0.0f : 1.0f);
    if (mute && n <= 0 && logFailure) Log(L"mouth: volume of sound object %llu: %d listeners", (unsigned long long)object, n);
    if (mute) wwise::ClearAuxSends(object);
    wwise::SetOcclusion(object, mute ? 1.0f : 0.0f);
}

// After the last carrier the object stays silent a little longer (a late carrier or the reverb tail must not be heard).
constexpr unsigned kHoldMs = 600;
uint64_t g_holdObject = 0;
DWORD g_holdUntil = 0;

void ReleaseMouth(const wchar_t* reason) {
    if (!g_mouth.active) return;
    g_mouth.active = false;
    g_holdObject = g_mouth.object;
    g_holdUntil = GetTickCount() + kHoldMs;
    Log(L"mouth: done on sound object %llu (%ls, %lu ms); sound back in %u ms", (unsigned long long)g_mouth.object,
        reason, GetTickCount() - g_mouth.start, kHoldMs);
}

// The hold after ReleaseMouth: keeps the object silent until g_holdUntil, then gives its sound back.
void UpdateHold() {
    if (!g_holdObject || g_mouth.active) return;
    if (GetTickCount() < g_holdUntil) { SilenceObject(g_holdObject, true, false); return; }
    SilenceObject(g_holdObject, false);
    Log(L"mouth: sound restored on sound object %llu", (unsigned long long)g_holdObject);
    g_holdObject = 0;
}

// Requests the next carrier in the list (the last one repeats), skipping the ones the NPC refused during this line,
// and records what was already playing.
void RequestCarrier() {
    uint16_t type = 0;
    for (size_t attempt = 0; attempt < g_mouth.types.size(); attempt++) {
        type = g_mouth.types[std::min(g_mouth.next, g_mouth.types.size() - 1)];
        g_mouth.next++;
        if (!g_mouth.refused.count(type)) break;
    }
    g_mouth.currentType = type;
    g_mouth.before.clear();
    g_mouth.fresh.clear();
    std::vector<uint64_t> list;
    wwise::ActiveObjects(list);
    for (uint64_t o : list)
        for (uint32_t id : wwise::PlayingIds(o)) g_mouth.before.insert({o, id});
    const wchar_t* r = speech::Request(g_mouth.actor, type, 0xFFFF);
    g_mouth.requestedAt = GetTickCount();
    g_mouth.voiceAt = 0;
    Log(L"mouth: carrier type %u (%lu ms after start); %ls", type, g_mouth.requestedAt - g_mouth.start, r);
}

// Starts the mouth: list of types ("auto", "0,4", ...), duration in ms and, with hasPos, the NPC's head position
// (used to find its sound object the first time).
void StartMouth(uintptr_t actor, const char* requested, unsigned durationMs, bool hasPos, double x, double y, double z) {
    if (!actor || !wwise::Load()) return;
    ReleaseMouth(L"new request");
    Mouth m;
    m.actor = actor;
    // "auto": Hello (type 0, 1.1-2.6 s), repeated; the last type of a list repeats until the voice ends.
    std::string list = strcmp(requested, "auto") ? requested : "0";
    for (char* p = &list[0]; *p;) {
        if (*p < '0' || *p > '9') break;
        const unsigned long t = strtoul(p, &p, 10);
        if (t < 0xFFFF) m.types.push_back((uint16_t)t);
        while (*p == ',') p++;
    }
    if (m.types.empty()) { Log(L"mouth: empty type list (%hs)", list.c_str()); return; }
    const auto known = g_soundObjectOfActor.find(m.actor);
    double dist = -1;
    if (known != g_soundObjectOfActor.end() && wwise::g_isActive(known->second)) m.object = known->second;
    else if (hasPos) m.object = wwise::Nearest(x, y, z, 1.2, &dist);
    if (g_holdObject && g_holdObject != m.object) SilenceObject(g_holdObject, false);   // a hold on another object
    g_holdObject = 0;
    SilenceObject(m.object, true);
    m.start = GetTickCount();
    m.minEnd = m.start + durationMs;
    m.pos[0] = x;
    m.pos[1] = y;
    m.pos[2] = z;
    m.hasPos = hasPos;
    m.active = true;
    g_mouth = m;
    Log(L"mouth: %u ms, types %hs, sound object %llu%ls (dist %.2f)", durationMs, list.c_str(), (unsigned long long)m.object,
        known != g_soundObjectOfActor.end() ? L" (known)" : L"", dist);
    RequestCarrier();
}

// One tick of the active mouth: find the carrier's voice, keep it silent, chain the next carrier until the WAV ends.
void UpdateMouth() {
    if (!g_mouth.active) return;
    const DWORD now = GetTickCount(), sinceRequest = now - g_mouth.requestedAt;
    if (g_mouth.fresh.empty() && sinceRequest < kCarrierWaitMs) {
        // Who started playing something new after the request? With the object known, only that object counts (a
        // footstep of the player on another object must not become "the voice"); without it, objects within 2 m.
        std::vector<uint64_t> list;
        if (g_mouth.object) list.push_back(g_mouth.object);
        else wwise::ActiveObjects(list);
        for (uint64_t o : list) {
            if (!g_mouth.object) {
                double p[3];
                if (!g_mouth.hasPos || !wwise::Position(o, p)) continue;
                const double dx = p[0] - g_mouth.pos[0], dy = p[1] - g_mouth.pos[1], dz = p[2] - g_mouth.pos[2];
                if (dx * dx + dy * dy + dz * dz > 4.0) continue;
            }
            std::vector<uint32_t> fresh;
            for (uint32_t id : wwise::PlayingIds(o))
                if (!g_mouth.before.count({o, id})) fresh.push_back(id);
            if (fresh.empty()) continue;
            if (o != g_mouth.object) {
                SilenceObject(g_mouth.object, false);
                SilenceObject(o, true);
                Log(L"mouth: native voice on sound object %llu (was %llu); silenced %lu ms after the request",
                    (unsigned long long)o, (unsigned long long)g_mouth.object, sinceRequest);
                g_mouth.object = o;
            }
            g_mouth.fresh = fresh;
            g_mouth.voiceAt = now;
            g_soundObjectOfActor[g_mouth.actor] = o;
            break;
        }
    }
    if (g_mouth.object) SilenceObject(g_mouth.object, true, false);   // the game may put the reverb sends back any time
    bool playing = false;
    if (g_mouth.object && !g_mouth.fresh.empty())
        for (uint32_t id : wwise::PlayingIds(g_mouth.object))
            for (uint32_t v : g_mouth.fresh)
                if (id == v) playing = true;
    const bool finished = !g_mouth.fresh.empty() && !playing;               // the carrier line ended
    const bool notSaid = g_mouth.fresh.empty() && sinceRequest >= kCarrierWaitMs;   // the type was not said
    if (finished)
        Log(L"mouth: carrier type %u lasted %lu ms (started %lu ms after the request)", g_mouth.currentType,
            now - g_mouth.voiceAt, g_mouth.voiceAt - g_mouth.requestedAt);
    if (notSaid) {
        Log(L"mouth: carrier type %u not said within %u ms; asking again", g_mouth.currentType, kCarrierWaitMs);
        g_mouth.refused.insert(g_mouth.currentType);
    }
    if (now - g_mouth.start > 30000) ReleaseMouth(L"timed out");
    else if ((finished || notSaid) && now + 400 < g_mouth.minEnd && g_mouth.next < 40) RequestCarrier();   // 30 s of voice at most
    else if ((finished || notSaid) && now + 400 >= g_mouth.minEnd) ReleaseMouth(finished ? L"native voice ended" : L"no carrier");
    else if (finished || notSaid) ReleaseMouth(L"carrier limit");
}

// Reads the rest of a command file after fscanf consumed the first line: the last non-empty line, trimmed, with '/'
// turned into '\'.
std::wstring ReadSecondLine(FILE* f) {
    char line[512] = {0}, last[512] = {0};
    while (fgets(line, sizeof line, f)) {
        size_t k = strlen(line);
        while (k && (line[k - 1] == '\n' || line[k - 1] == '\r' || line[k - 1] == ' ')) line[--k] = 0;
        if (k) memcpy(last, line, k + 1);
    }
    wchar_t w[512] = {0};
    if (last[0]) MultiByteToWideChar(CP_UTF8, 0, last, -1, w, 512);
    for (wchar_t* p = w; *p; p++)
        if (*p == L'/') *p = L'\\';
    return w;
}

// ---- voice files ------------------------------------------------------------------------------------------------
// BSX counts every file in data\ against a 4 MiB quota (about 40 s of voice), so voices stay outside it, in
// bin64\Parley\packs\<pack>\, and the ASI plays them with the Windows PlaySound (in the game's audio session: the
// game's volume in the Windows mixer applies). The WAV stays in memory (g_voiceBuffer) while it plays; the volume is
// applied to the samples (16-bit PCM). The ASI also reads the duration: BSX only reads 64 KiB at a time.
std::vector<uint8_t> g_voiceBuffer;

std::wstring FindVoice(const std::wstring& relative) {
    if (relative.empty() || relative.find(L"..") != std::wstring::npos) return L"";
    const std::wstring path = g_packsDir + relative;
    return GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES ? path : L"";
}

// Plays a PCM WAV at the given volume; returns its duration in ms (0 if it did not play).
unsigned PlayVoice(const std::wstring& path, float volume) {
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return 0;
    std::vector<uint8_t> b;
    _fseeki64(f, 0, SEEK_END);
    const long long size = _ftelli64(f);
    _fseeki64(f, 0, SEEK_SET);
    if (size > 12 && size < 64ll * 1024 * 1024) {
        b.resize((size_t)size);
        if (fread(b.data(), 1, b.size(), f) != b.size()) b.clear();
    }
    fclose(f);
    if (b.size() < 12 || memcmp(b.data(), "RIFF", 4) || memcmp(b.data() + 8, "WAVE", 4)) return 0;
    uint32_t bytesPerSecond = 0, bits = 0, dataSize = 0;
    size_t data = 0;
    for (size_t i = 12; i + 8 <= b.size();) {
        uint32_t t = 0;
        memcpy(&t, b.data() + i + 4, 4);
        if (!memcmp(b.data() + i, "fmt ", 4) && t >= 16 && i + 8 + 16 <= b.size()) {
            uint16_t format = 0, bitsPerSample = 0;
            memcpy(&format, b.data() + i + 8, 2);
            memcpy(&bytesPerSecond, b.data() + i + 16, 4);
            memcpy(&bitsPerSample, b.data() + i + 22, 2);
            bits = format == 1 ? bitsPerSample : 0;
        } else if (!memcmp(b.data() + i, "data", 4)) {
            data = i + 8;
            dataSize = (uint32_t)std::min<size_t>(t, b.size() - data);
            break;
        }
        i += 8 + (size_t)t + (t & 1);
    }
    if (!data || !bytesPerSecond) return 0;
    if (bits == 16 && volume >= 0 && std::fabs(volume - 1.0f) > 0.01f) {
        for (size_t i = data; i + 2 <= data + dataSize; i += 2) {
            int16_t s;
            memcpy(&s, b.data() + i, 2);
            const float v = std::max(-32768.0f, std::min(32767.0f, s * volume));
            s = (int16_t)v;
            memcpy(b.data() + i, &s, 2);
        }
    }
    PlaySoundW(nullptr, nullptr, 0);   // stop the previous voice before replacing the buffer it plays from
    g_voiceBuffer.swap(b);
    if (!PlaySoundW((LPCWSTR)g_voiceBuffer.data(), nullptr, SND_MEMORY | SND_ASYNC | SND_NODEFAULT)) return 0;
    return (unsigned)((unsigned long long)dataSize * 1000 / bytesPerSecond);
}

// voice.txt (engine): line 1 "actor_hex types volume [x y z]", line 2 "<pack>/<file>". Plays the voice and starts the
// mouth with it (types "-" or actor 0: voice only). The line volume is multiplied by Parley.ini VoiceVolume.
void HandleVoiceFile() {
    const std::wstring path = g_dataDir + L"voice.txt";
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return;
    unsigned long long actor = 0;
    char types[64] = {0};
    float volume = 1;
    double x = 0, y = 0, z = 0;
    const int n = fscanf(f, "%llx %63s %f %lf %lf %lf", &actor, types, &volume, &x, &y, &z);
    const std::wstring relative = ReadSecondLine(f);
    fclose(f);
    DeleteFileW(path.c_str());
    const std::wstring file = FindVoice(relative);
    if (n < 3 || file.empty()) {
        Log(L"voice: file not found (%ls) in %ls", relative.c_str(), g_packsDir.c_str());
        return;
    }
    const float finalVolume = (volume < 0 ? 1.0f : volume) * g_cfg.voiceVolume;
    const unsigned ms = PlayVoice(file, finalVolume);
    if (!ms) { Log(L"voice: %ls is not a playable PCM WAV", file.c_str()); return; }
    Log(L"voice: %ls (%u ms, volume %.2f)", relative.c_str(), ms, finalVolume);
    if (!actor || !strcmp(types, "-")) return;
    if (g_native) StartMouth((uintptr_t)actor, types, ms, n >= 6, x, y, z);
    else Log(L"voice: no mouth carriers (native features are off)");
}

// ---- native lines and AI events -----------------------------------------------------------------------------------
// speak.txt (engine): "actor_hex type param" -> the NPC says a native line of that aidialogtypeinfo type.
void HandleSpeakFile() {
    const std::wstring path = g_dataDir + L"speak.txt";
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return;
    unsigned long long actor = 0;
    unsigned type = 0, param = 0xFFFF;
    const int n = fscanf(f, "%llx %u %u", &actor, &type, &param);
    fclose(f);
    DeleteFileW(path.c_str());
    if (n < 2) return;
    if (!g_native) { Log(L"speak.txt ignored: native features are off"); return; }
    Log(L"%ls (actor %llx, type %u, param %u)", speech::Request((uintptr_t)actor, (uint16_t)type, (uint16_t)param),
        actor, type, param);
}

// ai_event.txt (engine): "actor_hex hash [delay]" -> AI event (gesture) on the NPC. The engine sends one at a time
// and waits for this file to be deleted.
void HandleAiEventFile() {
    const std::wstring path = g_dataDir + L"ai_event.txt";
    FILE* f = _wfopen(path.c_str(), L"rb");
    if (!f) return;
    unsigned long long actor = 0, delay = 0;
    unsigned hash = 0;
    const int n = fscanf(f, "%llx %u %llu", &actor, &hash, &delay);
    fclose(f);
    DeleteFileW(path.c_str());
    if (n < 2 || !actor) return;
    if (!g_native) { Log(L"ai_event.txt ignored: native features are off"); return; }
    Log(L"%ls (actor %llx, event %u, delay %llu)", speech::SendAiEvent((uintptr_t)actor, hash, delay), actor, hash, delay);
}

// Send-queue observer -> engine. InteractionPreemptionStep (id 0xA51) = [u32 who][u32 target][u32 interaction key]...;
// each one becomes a line "<interaction key> <target key>" in interaction.txt.
void ForwardInteractions() {
    const uint32_t written = sendq::g_written.load(std::memory_order_acquire);
    if (written - sendq::g_read > sendq::kRingSize) sendq::g_read = written - sendq::kRingSize;
    for (; sendq::g_read != written; sendq::g_read++) {
        const sendq::Packet& p = sendq::g_ring[sendq::g_read % sendq::kRingSize];
        if (p.id != 0xA51 || p.size < 12) continue;
        uint32_t who, target, key;
        memcpy(&who, p.data, 4);
        memcpy(&target, p.data + 4, 4);
        memcpy(&key, p.data + 8, 4);
        Log(L"interaction: key %u target %u (from %u)", key, target, who);
        if (FILE* f = _wfopen((g_dataDir + L"interaction.txt").c_str(), L"ab")) {
            fprintf(f, "%u %u\n", key, target);
            fclose(f);
        }
    }
}

// ---- pack mirror --------------------------------------------------------------------------------------------------
// Packs live in bin64\Parley\packs\<pack>\ (dialogue.json and voice files). The engine can only read data\, so the
// ASI copies each dialogue.json to data\packs\<pack>\, compacted (no whitespace outside strings: BSX reads at most
// 64 KiB at a time), with a mirror.txt marker, and writes data\reload.txt when something changed. The mirror of a pack
// that left bin64\Parley\packs is deleted; only folders carrying mirror.txt are ever touched.
std::string CompactJson(const std::string& s) {
    std::string r;
    r.reserve(s.size());
    bool inString = false, escape = false;
    size_t i = (s.size() >= 3 && (uint8_t)s[0] == 0xEF && (uint8_t)s[1] == 0xBB && (uint8_t)s[2] == 0xBF) ? 3 : 0;
    for (; i < s.size(); i++) {
        const char ch = s[i];
        if (inString) {
            r += ch;
            if (escape) escape = false;
            else if (ch == '\\') escape = true;
            else if (ch == '"') inString = false;
        } else if (ch == '"') {
            inString = true;
            r += ch;
        } else if (ch != ' ' && ch != '\t' && ch != '\r' && ch != '\n') {
            r += ch;
        }
    }
    return r;
}

void MirrorPacks() {
    bool changed = false;
    std::set<std::wstring> sources;
    const std::wstring mirrorRoot = g_dataDir + L"packs\\";
    WIN32_FIND_DATAW d;
    HANDLE h = FindFirstFileW((g_packsDir + L"*").c_str(), &d);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || d.cFileName[0] == L'.') continue;
            const std::wstring name = d.cFileName;
            const std::string raw = ReadWholeFile(g_packsDir + name + L"\\dialogue.json");
            if (raw.empty()) continue;
            sources.insert(name);
            bool nameOk = name.size() <= 80;
            for (wchar_t ch : name)
                if (!(iswalnum(ch) && ch < 128) && ch != L'_' && ch != L'-' && ch != L' ' && ch != L'.') nameOk = false;
            const std::string json = CompactJson(raw);
            const std::wstring target = mirrorRoot + name + L"\\";
            if (ReadWholeFile(target + L"dialogue.json") == json) continue;
            if (!nameOk) {
                Log(L"packs: folder name \"%ls\" may only use unaccented letters, digits, space, _ - and .", name.c_str());
                continue;
            }
            if (json.size() > 65536)
                Log(L"packs: %ls/dialogue.json is %zu bytes even compacted; BSX only reads 64 KiB", name.c_str(), json.size());
            CreateDirectoryW(mirrorRoot.c_str(), nullptr);
            CreateDirectoryW(target.c_str(), nullptr);
            if (WriteWholeFile(target + L"dialogue.json", json) &&
                WriteWholeFile(target + L"mirror.txt", "Copy made by Parley.asi from bin64\\Parley\\packs. Edit the original there.\r\n")) {
                changed = true;
                Log(L"packs: %ls mirrored for the engine (%zu bytes)", name.c_str(), json.size());
            }
        } while (FindNextFileW(h, &d));
        FindClose(h);
    }
    h = FindFirstFileW((mirrorRoot + L"*").c_str(), &d);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || d.cFileName[0] == L'.') continue;
            const std::wstring folder = mirrorRoot + d.cFileName + L"\\";
            if (sources.count(d.cFileName) || GetFileAttributesW((folder + L"mirror.txt").c_str()) == INVALID_FILE_ATTRIBUTES)
                continue;
            DeleteFileW((folder + L"dialogue.json").c_str());
            DeleteFileW((folder + L"mirror.txt").c_str());
            RemoveDirectoryW(folder.c_str());
            changed = true;
            Log(L"packs: %ls left bin64\\Parley\\packs; mirror deleted", d.cFileName);
        } while (FindNextFileW(h, &d));
        FindClose(h);
    }
    if (changed) WriteWholeFile(g_dataDir + L"reload.txt", "1\n");
}

// ---- main loop ----------------------------------------------------------------------------------------------------
void Show(int mode) {
    if (mode == g_mode) return;
    const int before = g_mode;
    g_mode = mode;
    g_promptMode = mode == 2;
    const bool dialogue = mode == 1;
    if (dialogue != g_visible.load()) {
        g_visible = dialogue;
        g_lastMouseLParam = -1;
        if (dialogue) g_cursorX = g_cursorY = -1;   // Parley's cursor appears only once the mouse moves
        Log(L"dialogue %ls%ls", dialogue ? L"shown" : L"hidden: ", g_hideReason);
    }
    if (g_testMode == 1) {   // no input filter: the test window takes real clicks while the dialogue is shown
        LONG_PTR ex = GetWindowLongPtrW(g_window, GWL_EXSTYLE);
        ex = dialogue ? (ex & ~WS_EX_TRANSPARENT) : (ex | WS_EX_TRANSPARENT);
        SetWindowLongPtrW(g_window, GWL_EXSTYLE, ex);
    }
    if (mode) SetWindowPos(g_window, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    else ShowWindow(g_window, SW_HIDE);
    if (mode == 2 || before == 2) Log(L"prompt %ls", mode == 2 ? L"shown" : L"hidden");
}

DWORD WINAPI Worker(LPVOID) {
    const std::wstring invalid = LoadConfig();
    SYSTEMTIME t;
    GetLocalTime(&t);
    Log(L"---- Parley %hs started %04d-%02d-%02d; data folder %ls", kVersion, t.wYear, t.wMonth, t.wDay, g_dataDir.c_str());
    Log(L"config: CtrlMenuTalk=%hs QuickTalk=%hs PromptTalk=%hs VoiceVolume=%.2f",
        g_cfg.keyCtrlMenu ? KeyName(g_cfg.keyCtrlMenu).c_str() : "off", g_cfg.keyQuick ? KeyName(g_cfg.keyQuick).c_str() : "off",
        g_cfg.keyPrompt ? KeyName(g_cfg.keyPrompt).c_str() : "off", g_cfg.voiceVolume);
    if (!invalid.empty()) Log(L"config: invalid values kept at their defaults:%ls", invalid.c_str());
    if (g_testMode) Log(L"test mode %d (PARLEY_TEST)", g_testMode);
    CheckGameBuild();

    while (!g_game) {   // wait for the game window
        UpdateGameWindow();
        if (!g_game) Sleep(1000);
    }
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &g_d2d)) ||
        FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), reinterpret_cast<IUnknown**>(&g_dw)))) {
        Log(L"Direct2D/DirectWrite unavailable; the dialogue window is off");
        return 0;
    }
    WNDCLASSEXW wc{sizeof wc};
    wc.lpfnWndProc = WindowProc;
    wc.hInstance = g_module;
    wc.lpszClassName = kWindowClass;
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    RegisterClassExW(&wc);
    // Owned by the game window: always above it, but never above other programs.
    g_window = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT, kWindowClass,
                               L"Parley", WS_POPUP, 0, 0, 1, 1, g_game, nullptr, g_module, nullptr);
    g_windowAtomic = g_window;

    int formatsHeight = 0;
    DWORD lastWindowCheck = 0, lastQueueCheck = 0, lastMirror = 0;
    bool speechTried = false;
    for (;;) {
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if (GetTickCount() - lastWindowCheck > 1000 || !IsWindow(g_game)) {
            lastWindowCheck = GetTickCount();
            UpdateGameWindow();
            if (g_testMode != 1) {   // the click-through dialogue window leaves every click to the game window
                SubclassWindow(g_game, L"game window");
                CheckRawInputTargets();
            }
        }
        if (g_native) {
            if (!speechTried) {
                speechTried = true;
                if (const wchar_t* m = speech::Enable()) Log(L"%ls", m);
            }
            if (GetTickCount() - lastQueueCheck > 2000) {   // installs once the queue exists, then follows it
                lastQueueCheck = GetTickCount();
                if (const wchar_t* m = sendq::Install()) Log(L"%ls", m);
            }
            ForwardInteractions();
        }
        HandleSpeakFile();
        HandleAiEventFile();
        HandleVoiceFile();
        UpdateMouth();
        UpdateHold();
        if (!lastMirror || GetTickCount() - lastMirror > 3000) {
            lastMirror = GetTickCount();
            MirrorPacks();
        }
        ReadScreen();
        const int mode = ShouldShowDialogue() ? 1 : (ShouldShowPrompt() ? 2 : 0);
        Show(mode);
        if (mode) {
            RECT r;
            GetClientRect(g_game, &r);
            if (r.bottom != formatsHeight) {
                CreateTextFormats(r.bottom / 1080.0f);
                formatsHeight = r.bottom;
            }
            if (mode == 1) DrawDialogue();
            else DrawPrompt();
        }
        // Every 10 ms while a carrier is being silenced (the reverb must be cleared often, window or not), else 16 ms
        // with something on screen and 100 ms idle.
        Sleep((g_mouth.active || g_holdObject) ? 10 : (mode ? 16 : 100));
    }
    return 0;
}

}  // namespace

extern "C" BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID) {
    if (reason != DLL_PROCESS_ATTACH) return TRUE;
    g_module = h;
    DisableThreadLibraryCalls(h);
    wchar_t test[8] = {0};
    if (GetEnvironmentVariableW(L"PARLEY_TEST", test, 8) > 0) g_testMode = test[0] == L'2' ? 2 : (test[0] == L'1' ? 1 : 0);
    // The ASI loader also loads us into other programs started from bin64 (crashpad_handler.exe, the crash
    // reporter): a second Parley there would overwrite asi_status.txt and the log. Only run inside the game (or the
    // test host, in test mode).
    if (!g_testMode) {
        wchar_t host[MAX_PATH] = {0};
        GetModuleFileNameW(nullptr, host, MAX_PATH);
        const wchar_t* name = wcsrchr(host, L'\\');
        if (_wcsicmp(name ? name + 1 : host, L"CrimsonDesert.exe") != 0) return TRUE;
    }
    // Folders come from the ASI's own path: <bin64>\Parley.asi -> <bin64>\.
    wchar_t self[MAX_PATH] = {0};
    GetModuleFileNameW(h, self, MAX_PATH);
    std::wstring bin = self;
    bin = bin.substr(0, bin.find_last_of(L"\\/") + 1);
    g_dataDir = bin + L"BSX\\scripts\\parley\\data\\";
    g_parleyDir = bin + L"Parley\\";
    g_packsDir = g_parleyDir + L"packs\\";
    CreateDirectoryW((bin + L"BSX\\scripts\\parley").c_str(), nullptr);
    CreateDirectoryW(g_dataDir.c_str(), nullptr);
    // A conversation from the previous session must not come back: the engine rewrites the screen when it loads.
    DeleteFileW((g_dataDir + L"screen.txt").c_str());
    DeleteFileW((g_dataDir + L"choice.txt").c_str());
    CloseHandle(CreateThread(nullptr, 0, Worker, nullptr, 0, nullptr));
    return TRUE;
}
