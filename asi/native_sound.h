// The game's Wwise sound engine, through CrimsonDesert.exe's own exports (it exports 382 AK:: functions): everything
// is found by decorated name, so nothing here depends on build-specific addresses. The Wwise API can be called from
// any thread (it queues commands for the sound engine).
//
// Used by the mouth carriers: mute an NPC's sound object while a native line drives its face animation.
#pragma once
#include <windows.h>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace wwise {

constexpr int AK_Success = 1;

using FnIsActive = bool (*)(uint64_t);                             // Query::GetIsGameObjectActive
using FnPlayingIds = int (*)(uint64_t, uint32_t&, uint32_t*);      // Query::GetPlayingIDsFromGameObject
using FnListeners = int (*)(uint64_t, uint64_t*, uint32_t&);       // Query::GetListeners
using FnOutputBusVolume = int (*)(uint64_t, uint64_t, float);      // SetGameObjectOutputBusVolume(obj, listener, v)
using FnAuxSends = int (*)(uint64_t, void*, uint32_t);             // SetGameObjectAuxSendValues(obj, list, n)
using FnOcclusion = int (*)(uint64_t, uint64_t, float, float);     // SetObjectObstructionAndOcclusion(obj, lis, ob, oc)
struct AkObjectArray { uint64_t* items; uint32_t count, reserved; };   // AkArray<AkGameObjectID>
using FnActiveObjects = int (*)(AkObjectArray&);                   // Query::GetActiveGameObjects
using FnPosition = int (*)(uint64_t, void*);                       // Query::GetPosition
using FnFree = void (*)(int, void*);                               // MemoryMgr::Free
using FnInitForThread = void (*)();                                // MemoryMgr::InitForThread

inline FnIsActive g_isActive = nullptr;
inline FnPlayingIds g_playingIds = nullptr;
inline FnListeners g_listeners = nullptr;
inline FnOutputBusVolume g_outputBusVolume = nullptr;
inline FnAuxSends g_auxSends = nullptr;
inline FnOcclusion g_occlusion = nullptr;
inline FnActiveObjects g_activeObjects = nullptr;
inline FnPosition g_position = nullptr;
inline FnFree g_free = nullptr;
inline FnInitForThread g_initForThread = nullptr;

inline bool Load() {
    static bool tried = false, ok = false;
    if (tried) return ok;
    tried = true;
    HMODULE m = GetModuleHandleW(nullptr);
    g_isActive = (FnIsActive)GetProcAddress(m, "?GetIsGameObjectActive@Query@SoundEngine@AK@@YA_N_K@Z");
    g_playingIds = (FnPlayingIds)GetProcAddress(m, "?GetPlayingIDsFromGameObject@Query@SoundEngine@AK@@YA?AW4AKRESULT@@_KAEAIPEAI@Z");
    g_listeners = (FnListeners)GetProcAddress(m, "?GetListeners@Query@SoundEngine@AK@@YA?AW4AKRESULT@@_KPEA_KAEAI@Z");
    g_outputBusVolume = (FnOutputBusVolume)GetProcAddress(m, "?SetGameObjectOutputBusVolume@SoundEngine@AK@@YA?AW4AKRESULT@@_K0M@Z");
    g_auxSends = (FnAuxSends)GetProcAddress(m, "?SetGameObjectAuxSendValues@SoundEngine@AK@@YA?AW4AKRESULT@@_KPEAUAkAuxSendValue@@I@Z");
    g_occlusion = (FnOcclusion)GetProcAddress(m, "?SetObjectObstructionAndOcclusion@SoundEngine@AK@@YA?AW4AKRESULT@@_K0MM@Z");
    g_activeObjects = (FnActiveObjects)GetProcAddress(m, "?GetActiveGameObjects@Query@SoundEngine@AK@@YA?AW4AKRESULT@@AEAV?$AkArray@_K_KU?$AkArrayAllocatorNoAlign@$0A@@@UAkGrowByPolicy_Proportional@@U?$AkAssignmentMovePolicy@_K@@@@@Z");
    g_position = (FnPosition)GetProcAddress(m, "?GetPosition@Query@SoundEngine@AK@@YA?AW4AKRESULT@@_KAEAVAkWorldTransform@@@Z");
    g_free = (FnFree)GetProcAddress(m, "?Free@MemoryMgr@AK@@YAXHPEAX@Z");
    g_initForThread = (FnInitForThread)GetProcAddress(m, "?InitForThread@MemoryMgr@AK@@YAXXZ");
    ok = g_isActive && g_playingIds && g_listeners && g_outputBusVolume;
    return ok;
}

// The object list is allocated by Wwise's memory manager (AkMemID_Object = 0): the calling thread must be
// registered with it (InitForThread, once per thread) and must give the memory back with Free.
inline bool ActiveObjects(std::vector<uint64_t>& out) {
    out.clear();
    if (!g_activeObjects || !g_free) return false;
    static thread_local bool threadReady = false;
    if (!threadReady && g_initForThread) { g_initForThread(); threadReady = true; }
    AkObjectArray list{nullptr, 0, 0};
    const int r = g_activeObjects(list);
    if (list.items) {
        if (r == AK_Success) out.assign(list.items, list.items + list.count);
        g_free(0, list.items);
    }
    return r == AK_Success;
}

// World position (the newer Wwise AkWorldTransform: front and up as floats, then the position as 3 doubles).
inline bool Position(uint64_t object, double p[3]) {
    if (!g_position) return false;
    alignas(16) uint8_t t[64] = {};
    if (g_position(object, t) != AK_Success) return false;
    memcpy(p, t + 24, 3 * sizeof(double));
    return true;
}

inline std::vector<uint32_t> PlayingIds(uint64_t object) {
    uint32_t ids[32] = {}, n = 32;
    std::vector<uint32_t> r;
    if (g_playingIds(object, n, ids) == AK_Success) r.assign(ids, ids + (n < 32 ? n : 32));
    return r;
}

// Sound object nearest to (x, y, z), up to maxDist metres; 0 if none.
inline uint64_t Nearest(double x, double y, double z, double maxDist, double* dist = nullptr) {
    std::vector<uint64_t> list;
    if (!ActiveObjects(list)) return 0;
    uint64_t best = 0;
    double bestDist = maxDist;
    for (uint64_t o : list) {
        double p[3];
        if (!Position(o, p)) continue;
        const double d = std::sqrt((p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y) + (p[2] - z) * (p[2] - z));
        if (d < bestDist) { bestDist = d; best = o; }
    }
    if (dist) *dist = bestDist;
    return best;
}

// Output bus volume of the object for each of its listeners (0 = mute, 1 = normal). Returns how many listeners
// changed, or -1 if the listeners could not be read.
inline int SetVolume(uint64_t object, float volume) {
    uint64_t listeners[8] = {};
    uint32_t n = 8;
    if (g_listeners(object, listeners, n) != AK_Success) return -1;
    int done = 0;
    for (uint32_t i = 0; i < n && i < 8; i++)
        if (g_outputBusVolume(object, listeners[i], volume) == AK_Success) done++;
    return done;
}

// Removes the aux sends (environment reverb) the game set on the object. The output bus volume only cuts the dry
// path; without this the muted voice stays faintly audible through the reverb (2026-12-06). The game can put the
// sends back at any time, so the mouth repeats this while it is active. Returns the AKRESULT, or -1 if missing.
inline int ClearAuxSends(uint64_t object) { return g_auxSends ? g_auxSends(object, nullptr, 0) : -1; }

// Occlusion (0..1) of the object for each of its listeners. Unlike the output bus volume, Wwise applies occlusion to
// the dry path AND the aux sends, so full occlusion also quiets what still reaches the reverb between two
// ClearAuxSends calls. Returns how many listeners changed, or -1.
inline int SetOcclusion(uint64_t object, float occlusion) {
    if (!g_occlusion) return -1;
    uint64_t listeners[8] = {};
    uint32_t n = 8;
    if (g_listeners(object, listeners, n) != AK_Success) return -1;
    int done = 0;
    for (uint32_t i = 0; i < n && i < 8; i++)
        if (g_occlusion(object, listeners[i], 0.0f, occlusion) == AK_Success) done++;
    return done;
}

}  // namespace wwise
