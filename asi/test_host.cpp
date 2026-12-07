// Out-of-game test host for Parley.asi: a 1600x900 window with a background image that loads the DLL.
// Usage: test_host.exe <background image or -> <path\Parley.asi> [offscreen]
// With PARLEY_TEST=1 the ASI draws although no game is in front, installs no hooks and saves
// BSX\scripts\parley\data\screen.bmp next to the ASI (PARLEY_TEST=2: the same with the real hooks, for latency tests).
// "offscreen" places the window beyond the desktop, so a test never covers what the user is doing; the screenshot
// comes from the ASI's own buffer, not from the screen.
#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <gdiplus.h>
#include <cwchar>

static Gdiplus::Image* g_background = nullptr;

LRESULT CALLBACK Proc(HWND h, UINT m, WPARAM wp, LPARAM lp) {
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
    if (argc > 2) LoadLibraryW(argv[2]);
    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    Gdiplus::GdiplusShutdown(token);
    return 0;
}
