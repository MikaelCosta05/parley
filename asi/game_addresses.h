// Game addresses for Parley's native features (native lines and mouth carriers, AI events, the send-queue observer).
//
// With CDAL installed (bin64\cdal.dll, which BSX needs anyway), the addresses come from it, so a game update only needs
// CDAL's data and Parley's site pack updated, not a new Parley.asi:
// - ClientRequest::Framework from CDAL's own database (id 336);
// - the rest from Parley's site pack, bin64\CDAL\packs\parley\ (made with CDAL's pack tool from asi\cdal_pack\pack.json;
//   its reference build is 1.0.0.4084 since Parley 0.7.0, 1.0.0.3850 before).
//   A function Parley calls must come back Verified (its code is the one Parley was made for) or, on a game build the
//   pack has no file for yet, Scanned with the first bytes Parley expects.
// On a build the pack does not cover, the AI component's vtable is the one whose slot 51 is EnqueueEvent (found by its
// bytes, checked by its RTTI name), and RequestDialogue its slot 94.
// Without CDAL or the pack, the addresses known for game build 1.0.0.3850 are used, on that build only.
//
// cdal.dll is called through GetProcAddress with the C ABI of CDAL 0.8's cdal.h, declared here; Parley contains no
// CDAL code and works without it.
#pragma once
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <string>
#include "safe_memory.h"

namespace addr {

struct Site {
    uintptr_t address = 0;
    const char* how = "missing";   // where it came from: "pack", "pack, scanned", "CDAL", "RTTI", "built-in"
};

inline Site g_aiVtable, g_requestDialogue, g_enqueueEvent, g_eventConstruct, g_eventTail, g_sendqPush, g_framework;

constexpr const char* kReferenceBuild = "1.0.0.3850";
constexpr uint32_t kCdalFramework = 336;   // ClientRequest::Framework
constexpr const char* kAiComponentType = ".?AVClientAiActorComponent@pa@@";

// Build 1.0.0.3850 (RVAs) and the first bytes of the functions, as checked before trusting a scanned address.
struct Known { const char* site; uintptr_t rva; uint8_t bytes[12]; bool bytesKnown; };
inline const Known kKnown[] = {
    {"AiActorComponent::vftable", 0x5B57D80, {}, false},
    {"AiActorComponent::RequestDialogue", 0xA81370, {}, false},   // a jump into the protector's VM: no stable bytes
    {"AiActorComponent::EnqueueEvent", 0xA7F990, {0x48, 0x89, 0x5C, 0x24, 0x08, 0x48, 0x89, 0x6C, 0x24, 0x10, 0x48, 0x89}, true},
    {"AiEvent::Construct", 0x19E8F90, {0x40, 0x53, 0x48, 0x83, 0xEC, 0x30, 0xC7, 0x01, 0xFF, 0xFF, 0x00, 0x00}, true},
    {"AiEvent::Tail", 0x2363C20, {0x40, 0x53, 0x48, 0x83, 0xEC, 0x20, 0x8B, 0xD9, 0xB9, 0x9C, 0x00, 0x00}, true},
    {"SendQueue::Push", 0x16E9A10, {0x48, 0x89, 0x5C, 0x24, 0x10, 0x48, 0x89, 0x74, 0x24, 0x18, 0x57, 0x48}, true},
};
constexpr uintptr_t kFrameworkRva = 0x73F0CB0;

inline const Known* FindKnown(const char* site) {
    for (const Known& k : kKnown)
        if (!strcmp(k.site, site)) return &k;
    return nullptr;
}

inline bool BytesAt(uintptr_t address, const uint8_t* expected, size_t n) {
    uint8_t read[16] = {};
    return address && n <= sizeof(read) && safemem::Copy((const void*)address, read, n) && memcmp(read, expected, n) == 0;
}

// ---- cdal.dll ----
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

struct Cdal {
    HMODULE dll = nullptr;
    void* pack = nullptr;
    uint32_t (*apiVersion)() = nullptr;
    int (*init)() = nullptr;
    uintptr_t (*address)(uint32_t) = nullptr;
    uintptr_t (*vtableByType)(const char*) = nullptr;
    const char* (*buildName)() = nullptr;
    int (*packOpen)(const char*, const void*, void**) = nullptr;
    int (*packLookup)(void*, uint32_t, EntryInfo*) = nullptr;
    uint32_t (*packIdByName)(void*, const char*) = nullptr;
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
    Get(m, c.vtableByType, "cdal_vtable_by_type");
    Get(m, c.buildName, "cdal_build_name");
    Get(m, c.packOpen, "cdal_pack_open");
    Get(m, c.packLookup, "cdal_pack_lookup");
    Get(m, c.packIdByName, "cdal_pack_id_by_name");
    Get(m, c.lastError, "cdal_last_error");
    const uint32_t api = c.apiVersion ? c.apiVersion() : 0;
    if (api < 4 || !c.init || !c.address || !c.packOpen || !c.packLookup || !c.packIdByName) {
        log += L"CDAL: cdal.dll is too old (API " + std::to_wstring(api) + L"; 4 or later is needed)\n";
        c.dll = nullptr;
        return;
    }
    const int r = c.init();
    wchar_t line[200];
    swprintf(line, 200, L"CDAL: API %u, cdal_init %d, database %hs\n", api, r,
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
    const Known* k = FindKnown(name);
    if (e.status == kScanned && k && k->bytesKnown && BytesAt(e.address, k->bytes, 12)) {
        s.address = e.address;
        s.how = "pack, scanned";
    }
    return s;
}

inline Site BuiltIn(const char* name, bool referenceBuild) {
    Site s;
    const Known* k = FindKnown(name);
    if (!referenceBuild || !k) return s;
    s.address = (uintptr_t)GetModuleHandleW(nullptr) + k->rva;
    if (k->bytesKnown && !BytesAt(s.address, k->bytes, 12)) { s.address = 0; return s; }
    s.how = "built-in";
    return s;
}

inline Site Pick(const char* name, bool isFunction, bool referenceBuild) {
    Site s = FromPack(name, isFunction);
    return s.address ? s : BuiltIn(name, referenceBuild);
}

// ---- the AI component's vtable on a build the pack does not cover ----
// Slot 51 of ClientAiActorComponent's vtable is EnqueueEvent and slot 94 RequestDialogue (0x19E0 bytes after it on
// 3850 and 4084). The class has no RTTI in the game (its vtable is not preceded by a CompleteObjectLocator, so CDAL's
// lookup by type gives 0). When the pack has no vtable but EnqueueEvent was found by its bytes, the vtable is the one in
// the game image whose slot 51 points at it: every slot up to 94 must point into the image, and the candidate must be
// the only one (a class with RTTI naming AiActorComponent wins over others). RequestDialogue is then its slot 94, taken
// only if it starts like on the reference build: a jump (E9) into the protector's code, inside the image.
constexpr int kSlotEnqueueEvent = 51, kSlotRequestDialogue = 94;

inline uintptr_t ScanQwordRaw(uintptr_t from, size_t size, uint64_t value) {
    __try {
        const uint64_t* p = reinterpret_cast<const uint64_t*>(from);
        for (size_t i = 0, n = size / 8; i < n; ++i)
            if (p[i] == value) return from + i * 8;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
    }
    return 0;
}

inline bool InImage(uintptr_t a) {
    const uintptr_t base = (uintptr_t)GetModuleHandleW(nullptr);
    const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + reinterpret_cast<const IMAGE_DOS_HEADER*>(base)->e_lfanew);
    return a >= base && a < base + nt->OptionalHeader.SizeOfImage;
}

// Decorated RTTI name of a primary vtable (CompleteObjectLocator at vtable - 8, offset 0), "" if it has none.
inline std::string RttiName(uintptr_t vtable) {
    const uintptr_t image = (uintptr_t)GetModuleHandleW(nullptr);
    uintptr_t col = 0;
    uint32_t c[6] = {};
    if (!safemem::Copy((const void*)(vtable - 8), &col, 8) || !InImage(col) || !safemem::Copy((const void*)col, c, sizeof c))
        return "";
    if (c[0] != 1 || c[1] != 0 || image + c[5] != col || !InImage(image + c[3])) return "";
    char name[96] = {};
    if (!safemem::Copy((const void*)(image + c[3] + 0x10), name, sizeof name - 1)) return "";
    return name[0] == '.' ? std::string(name) : "";
}

inline bool SlotsInImage(uintptr_t vt, int slots) {
    for (int i = 0; i < slots; ++i) {
        uintptr_t f = 0;
        if (!safemem::Copy((const void*)(vt + i * 8), &f, 8) || !InImage(f)) return false;
    }
    return true;
}

// The vtable (in the image, outside its code) whose `slot` points at `function` and whose first `slots` entries all
// point into the image. `note` says what was found, for the log.
inline uintptr_t VtableWithSlot(uintptr_t function, int slot, int slots, std::string& note) {
    const uintptr_t image = (uintptr_t)GetModuleHandleW(nullptr);
    uintptr_t best = 0, named = 0;
    int found = 0;
    std::string bestName;
    uintptr_t addr = image;
    MEMORY_BASIC_INFORMATION mbi;
    while (VirtualQuery((const void*)addr, &mbi, sizeof mbi) && (uintptr_t)mbi.AllocationBase == image) {
        const uintptr_t base = (uintptr_t)mbi.BaseAddress;
        const DWORD kind = mbi.Protect & 0xFF;
        const bool code = kind == PAGE_EXECUTE || kind == PAGE_EXECUTE_READ || kind == PAGE_EXECUTE_READWRITE ||
                          kind == PAGE_EXECUTE_WRITECOPY;
        if (mbi.State == MEM_COMMIT && safemem::Readable(mbi.Protect) && !code) {
            uintptr_t at = base;
            size_t left = mbi.RegionSize;
            while (left >= 8) {
                const uintptr_t hit = ScanQwordRaw(at, left, function);
                if (!hit) break;
                const uintptr_t vt = hit - slot * 8;
                if (SlotsInImage(vt, slots)) {
                    ++found;
                    const std::string name = RttiName(vt);
                    if (!named && name.find("AiActorComponent") != std::string::npos) named = vt, bestName = name;
                    if (!best) best = vt;
                }
                left -= hit + 8 - at;
                at = hit + 8;
            }
        }
        addr = base + mbi.RegionSize;
    }
    if (named) { note = bestName; return named; }
    if (found == 1) { note = "no RTTI, the only candidate"; return best; }
    note = found ? std::to_string(found) + " candidates, none taken" : "no candidate";
    return 0;
}

// Resolves every address. Returns the log lines. Call once, from Parley's worker thread, after the game window exists.
inline std::wstring Resolve(const std::string& build) {
    std::wstring log;
    const bool reference = build == kReferenceBuild;
    OpenCdal(log);
    g_aiVtable = Pick("AiActorComponent::vftable", false, reference);
    // Site packs from 1.0.0.4084 on: the class has no RTTI there, so the vtable is a data site found by the code that
    // loads it (a new name: the old site was an RTTI vtable).
    if (!g_aiVtable.address) g_aiVtable = FromPack("AiActorComponent::vtable", false);
    if (!g_aiVtable.address && g_cdal.dll && g_cdal.vtableByType) {
        g_aiVtable.address = g_cdal.vtableByType(kAiComponentType);
        if (g_aiVtable.address) g_aiVtable.how = "RTTI";
    }
    g_requestDialogue = Pick("AiActorComponent::RequestDialogue", true, reference);
    g_enqueueEvent = Pick("AiActorComponent::EnqueueEvent", true, reference);
    if (!g_aiVtable.address && g_enqueueEvent.address) {
        std::string cls;
        g_aiVtable.address = VtableWithSlot(g_enqueueEvent.address, kSlotEnqueueEvent, kSlotRequestDialogue + 1, cls);
        if (g_aiVtable.address) g_aiVtable.how = "the vtable whose slot 51 is EnqueueEvent";
        log += L"AiActorComponent vtable by EnqueueEvent: " + std::wstring(cls.begin(), cls.end()) + L"\n";
    }
    if (!g_requestDialogue.address && g_aiVtable.address) {
        uintptr_t f = 0;
        uint8_t op = 0;
        if (safemem::Copy((const void*)(g_aiVtable.address + kSlotRequestDialogue * 8), &f, 8) && InImage(f) &&
            safemem::Copy((const void*)f, &op, 1) && op == 0xE9) {
            g_requestDialogue.address = f;
            g_requestDialogue.how = "vtable slot 94";
        }
    }
    g_eventConstruct = Pick("AiEvent::Construct", true, reference);
    g_eventTail = Pick("AiEvent::Tail", true, reference);
    g_sendqPush = Pick("SendQueue::Push", true, reference);
    if (g_cdal.dll && g_cdal.address) {
        g_framework.address = g_cdal.address(kCdalFramework);
        if (g_framework.address) g_framework.how = "CDAL";
    }
    if (!g_framework.address && reference) {
        g_framework.address = (uintptr_t)GetModuleHandleW(nullptr) + kFrameworkRva;
        g_framework.how = "built-in";
    }
    const uintptr_t base = (uintptr_t)GetModuleHandleW(nullptr);
    const struct { const char* name; const Site& s; } all[] = {
        {"AiActorComponent vtable", g_aiVtable}, {"RequestDialogue", g_requestDialogue},
        {"EnqueueEvent", g_enqueueEvent}, {"AiEvent construct", g_eventConstruct}, {"AiEvent tail", g_eventTail},
        {"send queue push", g_sendqPush}, {"ClientRequest framework", g_framework}};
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

inline bool SpeechReady() { return g_aiVtable.address && g_requestDialogue.address; }
inline bool EventsReady() { return g_aiVtable.address && g_enqueueEvent.address && g_eventConstruct.address && g_eventTail.address; }
// The observer reads the queue at offsets that only the push function's code pins down: it needs that function to be
// the one Parley was made for (verified or built-in), not merely found.
inline bool SendQueueReady() {
    return g_framework.address && g_sendqPush.address && strcmp(g_sendqPush.how, "pack, scanned") != 0;
}

}  // namespace addr
