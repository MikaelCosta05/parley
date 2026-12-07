// Checked reads of this process's own memory (the game's), without ReadProcessMemory: every page of the range must be
// committed, readable and not a guard page (VirtualQuery) before the bytes are copied. Used for pointers that may be
// stale (an NPC that just despawned): such a read fails instead of crashing.
#pragma once
#include <windows.h>
#include <cstdint>
#include <cstring>

namespace safemem {

inline bool Readable(DWORD protect) {
    if (protect & (PAGE_GUARD | PAGE_NOACCESS)) return false;
    switch (protect & 0xFF) {
        case PAGE_READONLY: case PAGE_READWRITE: case PAGE_WRITECOPY:
        case PAGE_EXECUTE_READ: case PAGE_EXECUTE_READWRITE: case PAGE_EXECUTE_WRITECOPY:
            return true;
        default:
            return false;
    }
}

inline bool Copy(const void* from, void* to, size_t n) {
    if (!from || !to) return false;
    const uint8_t* p = static_cast<const uint8_t*>(from);
    size_t left = n;
    while (left) {
        MEMORY_BASIC_INFORMATION mbi;
        if (!VirtualQuery(p, &mbi, sizeof mbi) || mbi.State != MEM_COMMIT || !Readable(mbi.Protect)) return false;
        const size_t inRegion = static_cast<const uint8_t*>(mbi.BaseAddress) + mbi.RegionSize - p;
        const size_t chunk = left < inRegion ? left : inRegion;
        p += chunk;
        left -= chunk;
    }
    memcpy(to, from, n);
    return true;
}

}  // namespace safemem
