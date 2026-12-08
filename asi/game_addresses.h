// Game addresses for Parley's native features (native lines and mouth carriers, AI events, and the SendPacket observer).
//
// Addresses come from CDAL (bin64\cdal.dll, which BSX needs anyway), so a game update only needs CDAL's data and
// Parley's site pack updated, not a new Parley.asi:
// - ClientRequest::SendPacket from CDAL's own database (resolved by name, never a raw numeric ID);
// - the rest from Parley's site pack, bin64\CDAL\packs\parley\ (made with CDAL's pack tool from asi\cdal_pack\pack.json).
//   A function Parley calls must come back Verified (its code is the one Parley was made for) or, on a game build the
//   pack has no file for yet, Scanned with the first bytes Parley expects.
//
// cdal.dll is called through GetProcAddress with the C ABI of CDAL's cdal.h / hooks.h; Parley contains no CDAL code.
#pragma once
#include <windows.h>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string>
#include "safe_memory.h"

namespace addr {

struct Site {
    uintptr_t address = 0;
    const char* how = "missing";   // where it came from: "pack", "pack, scanned", "CDAL", "RTTI"
};

inline Site g_aiVtable, g_requestDialogue, g_enqueueEvent, g_eventConstruct, g_eventTail, g_sendPacket;
inline uint32_t g_sendPacketId = 0;

constexpr const char* kAiComponentType = ".?AVClientAiActorComponent@pa@@";

// First bytes checked when a site-pack function is only Scanned (or before calling AI event functions).
struct ExpectedBytes { const char* site; uint8_t bytes[12]; };
inline const ExpectedBytes kExpectedBytes[] = {
    {"AiActorComponent::EnqueueEvent", {0x48, 0x89, 0x5C, 0x24, 0x08, 0x48, 0x89, 0x6C, 0x24, 0x10, 0x48, 0x89}},
    {"AiEvent::Construct", {0x40, 0x53, 0x48, 0x83, 0xEC, 0x30, 0xC7, 0x01, 0xFF, 0xFF, 0x00, 0x00}},
    {"AiEvent::Tail", {0x40, 0x53, 0x48, 0x83, 0xEC, 0x20, 0x8B, 0xD9, 0xB9, 0x9C, 0x00, 0x00}},
};

inline const ExpectedBytes* FindExpectedBytes(const char* site) {
    for (const ExpectedBytes& k : kExpectedBytes)
        if (!strcmp(k.site, site)) return &k;
    return nullptr;
}

inline bool BytesAt(uintptr_t address, const uint8_t* expected, size_t n) {
    uint8_t read[16] = {};
    return address && n <= sizeof(read) && safemem::Copy((const void*)address, read, n) && memcmp(read, expected, n) == 0;
}

// ---- cdal.dll C ABI ----
struct EntryInfo {   // cdal_entry_info
    uint32_t struct_size;
    uint32_t id;
    const char* name;
    int kind;
    int status;      // 0 missing, 1 resolved, 2 verified, 3 scanned
    int ok;
    uint64_t value;
    uintptr_t address;
};
enum { kMissing = 0, kResolved = 1, kVerified = 2, kScanned = 3 };

struct HookOptions {   // cdal_hook_options
    uint32_t struct_size;
    const char* owner;
    int32_t priority;
};

struct FeatureReport {   // cdal_feature_report (API 6 prefix, error_code appended in API 9)
    uint32_t struct_size;
    const char* owner;
    const char* feature;
    uint32_t state;      // 1 on, 2 off
    const char* reason;
    const uint32_t* ids;
    uint32_t id_count;
    uint32_t error_code;
};

enum FeatureError : uint32_t {
    kErrNone = 0,
    kErrMissingId = 1,
    kErrHookConflict = 2,
    kErrHookFailed = 3,
};

struct Cdal {
    HMODULE dll = nullptr;
    void* pack = nullptr;
    uint32_t api = 0;
    uint32_t (*apiVersion)() = nullptr;
    int (*init)() = nullptr;
    uintptr_t (*address)(uint32_t) = nullptr;
    uint32_t (*idByName)(const char*) = nullptr;
    uintptr_t (*vtableByType)(const char*) = nullptr;
    const char* (*buildName)() = nullptr;
    int (*packOpen)(const char*, const void*, void**) = nullptr;
    int (*packLookup)(void*, uint32_t, EntryInfo*) = nullptr;
    uint32_t (*packIdByName)(void*, const char*) = nullptr;
    int (*hookFunctionId)(uint32_t, void*, void**, const HookOptions*, uint32_t*) = nullptr;
    int (*reportFeature)(const FeatureReport*) = nullptr;
    const char* (*lastError)() = nullptr;
};
inline Cdal g_cdal;

template <typename F> inline void Get(HMODULE m, F& f, const char* name) { f = reinterpret_cast<F>(GetProcAddress(m, name)); }

// Loads bin64\cdal.dll (already loaded by BSX in a normal setup) and opens Parley's site pack. Appends log lines.
inline void OpenCdal(std::wstring& log) {
    wchar_t exe[MAX_PATH] = {0};
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    std::wstring dir = exe;
    dir.resize(dir.find_last_of(L"\\/") + 1);
    HMODULE m = GetModuleHandleW(L"cdal.dll");
    if (!m) m = LoadLibraryExW((dir + L"cdal.dll").c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!m) { log += L"CDAL: bin64\\cdal.dll not found\n"; return; }
    Cdal& c = g_cdal;
    c.dll = m;
    Get(m, c.apiVersion, "cdal_api_version");
    Get(m, c.init, "cdal_init");
    Get(m, c.address, "cdal_address");
    Get(m, c.idByName, "cdal_id_by_name");
    Get(m, c.vtableByType, "cdal_vtable_by_type");
    Get(m, c.buildName, "cdal_build_name");
    Get(m, c.packOpen, "cdal_pack_open");
    Get(m, c.packLookup, "cdal_pack_lookup");
    Get(m, c.packIdByName, "cdal_pack_id_by_name");
    Get(m, c.hookFunctionId, "cdal_hook_function_id");
    Get(m, c.reportFeature, "cdal_report_feature");
    Get(m, c.lastError, "cdal_last_error");
    c.api = c.apiVersion ? c.apiVersion() : 0;
    if (c.api < 4 || !c.init || !c.address || !c.idByName || !c.packOpen || !c.packLookup || !c.packIdByName ||
        !c.hookFunctionId) {
        log += L"CDAL: cdal.dll is too old (API " + std::to_wstring(c.api) + L"; 4 or later is needed)\n";
        c.dll = nullptr;
        return;
    }
    const int r = c.init();
    wchar_t line[200];
    swprintf(line, 200, L"CDAL: API %u, cdal_init %d, database %hs\n", c.api, r,
             c.buildName && c.buildName() && *c.buildName() ? c.buildName() : "(none)");
    log += line;
    const int p = c.packOpen("parley", nullptr, &c.pack);
    if (p != 0 || !c.pack) {
        swprintf(line, 200, L"CDAL: Parley's site pack (bin64\\CDAL\\packs\\parley) not opened: %d %hs\n", p,
                 c.lastError && c.lastError() ? c.lastError() : "");
        log += line;
        c.pack = nullptr;
    }
}

// One site from the pack: Verified/Resolved are trusted; Scanned only with the expected first bytes.
inline Site FromPack(const char* name, bool isFunction) {
    Site s;
    if (!g_cdal.pack) return s;
    const uint32_t id = g_cdal.packIdByName(g_cdal.pack, name);
    if (!id) return s;
    EntryInfo e{};
    e.struct_size = sizeof e;
    if (g_cdal.packLookup(g_cdal.pack, id, &e) != 0 || !e.ok || !e.address) return s;
    if (e.status == kVerified || e.status == kResolved || (!isFunction && e.status == kScanned)) {
        s.address = e.address;
        s.how = e.status == kScanned ? "pack, scanned" : "pack";
        return s;
    }
    const ExpectedBytes* k = FindExpectedBytes(name);
    if (e.status == kScanned && k && BytesAt(e.address, k->bytes, 12)) {
        s.address = e.address;
        s.how = "pack, scanned";
    }
    return s;
}

// Resolves every address through CDAL and Parley's site pack. Returns log lines. Call once from the worker thread.
inline std::wstring Resolve() {
    std::wstring log;
    OpenCdal(log);
    g_aiVtable = FromPack("AiActorComponent::vftable", false);
    if (!g_aiVtable.address && g_cdal.dll && g_cdal.vtableByType) {
        g_aiVtable.address = g_cdal.vtableByType(kAiComponentType);
        if (g_aiVtable.address) g_aiVtable.how = "RTTI";
    }
    g_requestDialogue = FromPack("AiActorComponent::RequestDialogue", true);
    g_enqueueEvent = FromPack("AiActorComponent::EnqueueEvent", true);
    g_eventConstruct = FromPack("AiEvent::Construct", true);
    g_eventTail = FromPack("AiEvent::Tail", true);
    if (g_cdal.dll && g_cdal.idByName && g_cdal.address) {
        g_sendPacketId = g_cdal.idByName("ClientRequest::SendPacket");
        if (g_sendPacketId) {
            g_sendPacket.address = g_cdal.address(g_sendPacketId);
            if (g_sendPacket.address) g_sendPacket.how = "CDAL";
        }
    }
    const uintptr_t base = (uintptr_t)GetModuleHandleW(nullptr);
    const struct { const char* name; const Site& s; } all[] = {
        {"AiActorComponent vtable", g_aiVtable}, {"RequestDialogue", g_requestDialogue},
        {"EnqueueEvent", g_enqueueEvent}, {"AiEvent construct", g_eventConstruct}, {"AiEvent tail", g_eventTail},
        {"ClientRequest::SendPacket", g_sendPacket}};
    for (const auto& a : all) {
        wchar_t line[160];
        if (a.s.address)
            swprintf(line, 160, L"address: %hs at rva 0x%llx (%hs)\n", a.name, (unsigned long long)(a.s.address - base), a.s.how);
        else
            swprintf(line, 160, L"address: %hs not available\n", a.name);
        log += line;
    }
    return log;
}

inline void ReportFeature(const char* feature, bool on, const char* reason = nullptr,
                          const uint32_t* ids = nullptr, uint32_t idCount = 0,
                          uint32_t errorCode = kErrNone) {
    if (!g_cdal.dll || !g_cdal.reportFeature || !feature || !*feature) return;
    FeatureReport r{};
    r.struct_size = g_cdal.api >= 9 ? sizeof(FeatureReport) : static_cast<uint32_t>(offsetof(FeatureReport, error_code));
    r.owner = "Parley";
    r.feature = feature;
    r.state = on ? 1u : 2u;
    r.reason = (!on && reason && *reason) ? reason : nullptr;
    r.ids = ids;
    r.id_count = idCount;
    r.error_code = on ? kErrNone : errorCode;
    (void)g_cdal.reportFeature(&r);
}

inline bool SpeechReady() { return g_aiVtable.address && g_requestDialogue.address; }
inline bool EventsReady() { return g_aiVtable.address && g_enqueueEvent.address && g_eventConstruct.address && g_eventTail.address; }
inline bool SendPacketReady() { return g_cdal.dll && g_cdal.hookFunctionId && g_sendPacketId && g_sendPacket.address; }

}  // namespace addr
