#!/bin/bash
# Builds Parley.asi with MSYS2's GCC (UCRT64), statically linked. Output: asi/build/Parley.asi
# Release builds use Microsoft Visual C++ instead: asi\build_msvc.bat. Both compile the same sources.
# "bash build.sh test" also builds the out-of-game test host: asi/build/test_host.exe
set -e
cd "$(dirname "$0")"
# Run from an MSYS2 UCRT64 shell (g++ already on PATH), or from any bash with MSYS2 at /ucrt64 or E:\msys64.
command -v g++ >/dev/null 2>&1 || export PATH="/ucrt64/bin:/e/msys64/ucrt64/bin:$PATH"
mkdir -p build
windres parley.rc -O coff -o build/parley_res.o
g++ -std=c++17 -O2 -Wall -Wno-unknown-pragmas -shared -static -static-libgcc -static-libstdc++ -s \
    -DUNICODE -D_UNICODE -o build/Parley.asi parley.cpp build/parley_res.o \
    -ld2d1 -ldwrite -luser32 -lgdi32 -lole32 -lwinmm -lversion
ls -la build/Parley.asi
if [ "$1" = "test" ]; then
    g++ -std=c++17 -O2 -Wall -municode -mwindows -static -s -DUNICODE -D_UNICODE \
        -o build/test_host.exe test_host.cpp -lgdiplus -lshell32 -lgdi32 -luser32 -lxinput
    ls -la build/test_host.exe
fi
