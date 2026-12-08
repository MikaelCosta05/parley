// Out-of-game test host for Parley.asi: a 1600x900 window with a background image that loads the DLL.
// Usage: test_host.exe <background image or -> <path\Parley.asi> [offscreen]
// With PARLEY_TEST=1 the ASI draws although no game is in front, filters no input and saves
// BSX\scripts\parley\data\screen.bmp next to the ASI (PARLEY_TEST=2: the same with the input filter on this window).
// "offscreen" places the window beyond the desktop, so a test never covers what the user is doing; the screenshot
// comes from the ASI's own buffer, not from the screen.
#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <gdiplus.h>
#include <xinput.h>
#include <cstdio>
#include <cwchar>

static Gdiplus::Image* g_background = nullptr;
static FILE* g_input = nullptr;   // host_input.txt: every key, button and wheel event that reached this window
static WORD g_padButtons = 0;     // controller 0 as this "game" last saw it (XInputGetState, like the game)
static int g_padStick = 0;

// Like the game, polls controller 0 every frame through its XInputGetState import; logs "pad <buttons> <stick>"
// (stick: -1, 0 or 1) whenever what it sees changes.
static void PollPad() {
    XINPUT_STATE st{};
    if (XInputGetState(0, &st) != ERROR_SUCCESS) return;
    const int stick = st.Gamepad.sThumbLY > 16000 ? 1 : (st.Gamepad.sThumbLY < -16000 ? -1 : 0);
    if (st.Gamepad.wButtons == g_padButtons && stick == g_padStick) return;
    g_padButtons = st.Gamepad.wButtons;
    g_padStick = stick;
    if (g_input) { fprintf(g_input, "pad %u %d\n", g_padButtons, g_padStick); fflush(g_input); }
}

static void Note(const char* what, unsigned value, bool down) {
    if (!g_input) return;
    fprintf(g_input, "%s %u %s\n", what, value, down ? "down" : "up");
    fflush(g_input);
}

LRESULT CALLBACK Proc(HWND h, UINT m, WPARAM wp, LPARAM lp) {
    switch (m) {
        case WM_KEYDOWN: case WM_SYSKEYDOWN: Note("key", (unsigned)wp, true); break;
        case WM_KEYUP: case WM_SYSKEYUP: Note("key", (unsigned)wp, false); break;
        case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: case WM_MOUSEWHEEL: Note("mouse", m, true); break;
        case WM_INPUT: {
            RAWINPUT in;
            UINT size = sizeof in;
            if (GetRawInputData(reinterpret_cast<HRAWINPUT>(lp), RID_INPUT, &in, &size, sizeof(RAWINPUTHEADER)) == (UINT)-1) break;
            if (in.header.dwType == RIM_TYPEKEYBOARD)
                Note("raw", in.data.keyboard.VKey, !(in.data.keyboard.Flags & RI_KEY_BREAK));
            else if (in.header.dwType == RIM_TYPEMOUSE && in.data.mouse.usButtonFlags)
                Note("rawbutton", in.data.mouse.usButtonFlags, true);
            break;
        }
    }
    if (m == WM_PAINT) {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(h, &ps);
        RECT r;
        GetClientRect(h, &r);
        Gdiplus::Graphics g(dc);
        if (g_background) g.DrawImage(g_background, 0, 0, r.right, r.bottom);
        else g.Clear(Gdiplus::Color(255, 40, 44, 48));
        EndPaint(h, &ps);
        return 0;
    }
    if (m == WM_TIMER) { PollPad(); return 0; }
    if (m == WM_DESTROY) { PostQuitMessage(0); return 0; }
    return DefWindowProcW(h, m, wp, lp);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, LPWSTR, int) {
    int argc;
    wchar_t** argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    Gdiplus::GdiplusStartupInput in;
    ULONG_PTR token;
    Gdiplus::GdiplusStartup(&token, &in, nullptr);
    if (argc > 1 && wcscmp(argv[1], L"-") != 0) g_background = Gdiplus::Image::FromFile(argv[1]);
    const bool offscreen = argc > 3 && _wcsicmp(argv[3], L"offscreen") == 0;
    WNDCLASSW wc{};
    wc.lpfnWndProc = Proc;
    wc.hInstance = inst;
    wc.lpszClassName = L"ParleyTestHost";
    RegisterClassW(&wc);
    RECT r{0, 0, 1600, 900};
    AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
    int x = 40, y = 40;
    if (offscreen) {
        x = GetSystemMetrics(SM_XVIRTUALSCREEN) + GetSystemMetrics(SM_CXVIRTUALSCREEN) + 200;
        y = GetSystemMetrics(SM_YVIRTUALSCREEN);
    }
    HWND h = CreateWindowExW(offscreen ? WS_EX_TOOLWINDOW : 0, L"ParleyTestHost", L"Parley - test", WS_OVERLAPPEDWINDOW,
                             x, y, r.right - r.left, r.bottom - r.top, nullptr, nullptr, inst, nullptr);
    ShowWindow(h, SW_SHOWNOACTIVATE);   // never take the focus from whoever is using the PC
    // Like the game: keyboard and mouse through Raw Input (following the focus) plus the legacy messages.
    RAWINPUTDEVICE devices[2] = {{0x01, 0x06, 0, nullptr}, {0x01, 0x02, 0, nullptr}};
    RegisterRawInputDevices(devices, 2, sizeof(RAWINPUTDEVICE));
    g_input = _wfopen(L"host_input.txt", L"w");
    if (argc > 2) LoadLibraryW(argv[2]);
    SetTimer(h, 1, 16, nullptr);
    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    Gdiplus::GdiplusShutdown(token);
    return 0;
}
