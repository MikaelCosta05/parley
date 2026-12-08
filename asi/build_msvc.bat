@echo off
rem Builds Parley.asi with Microsoft Visual C++ (the build used for releases). Output: asi\build\Parley.asi
rem Needs Visual Studio 2022 or later, or the free "Build Tools for Visual Studio", with the C++ workload
rem ("Desktop development with C++"). "build_msvc.bat test" also builds the out-of-game test host.
rem The C runtime is linked statically (/MT): the ASI needs no Visual C++ Redistributable.
setlocal
cd /d "%~dp0"
where cl >nul 2>nul
if not errorlevel 1 goto :build
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" goto :novs
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDIR=%%i"
if not defined VSDIR goto :novs
call "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" >nul 2>nul
where cl >nul 2>nul
if errorlevel 1 goto :novs

:build
if not exist build mkdir build
rc /nologo /fo build\parley.res parley.rc || exit /b 1
cl /nologo /std:c++17 /O2 /MT /EHsc /W3 /GS /guard:cf /utf-8 /DUNICODE /D_UNICODE /DNOMINMAX /D_CRT_SECURE_NO_WARNINGS ^
   /Fobuild\ parley.cpp build\parley.res /LD /Febuild\Parley.dll ^
   /link /OPT:REF /OPT:ICF /GUARD:CF /DYNAMICBASE /NXCOMPAT /NOIMPLIB /NOEXP ^
   d2d1.lib dwrite.lib user32.lib gdi32.lib ole32.lib winmm.lib version.lib || exit /b 1
move /y build\Parley.dll build\Parley.asi >nul || exit /b 1
del /q build\parley.obj 2>nul
echo built build\Parley.asi
if /i not "%~1"=="test" exit /b 0
cl /nologo /std:c++17 /O2 /MT /EHsc /W3 /utf-8 /DUNICODE /D_UNICODE /DNOMINMAX /D_CRT_SECURE_NO_WARNINGS /Fobuild\ test_host.cpp ^
   /Febuild\test_host.exe /link /SUBSYSTEM:WINDOWS gdiplus.lib shell32.lib gdi32.lib user32.lib xinput.lib || exit /b 1
del /q build\test_host.obj 2>nul
echo built build\test_host.exe
exit /b 0

:novs
echo The Visual C++ compiler was not found. Install Visual Studio or the free "Build Tools for Visual Studio"
echo with the C++ workload ("Desktop development with C++"), then run this file again.
exit /b 1
