// Observer of the client -> server send queue. Installed only when game_addresses.h trusts the push function below
// (verified by CDAL with Parley's site pack, or game build 1.0.0.3850), which pins down the offsets used here.
//
// Every request the game sends (ClientRequest::SendPacket, CDAL 335) is copied into an allocation and pushed onto a
// queue Q = **(*(base+0x73F0CB0) + 0xE0). The push (0x16e9a10) locks the queue through [Q]+8, stores the allocation
// pointer at *[Q+0x50] and ends with "jmp [[Q]+0x10]" (unlock) while the new request is still at the tail.
// Parley swaps slot 2 (unlock) of the queue class's vtable for Observe (VirtualProtect + pointer swap; no game code
// is changed). For the send queue it copies the new request's id and payload into a ring buffer; for any other
// object of that class it only forwards the call. Allocation +0x8000 = buffer; in the buffer the id (u16) is at +3,
// the route at +5, the size (u16) at +6 and the payload starts at +8.
//
// This is how the Ctrl-menu "Talk" item reaches Parley: choosing it sends InteractionPreemptionStep (id 0xA51).
#pragma once
#include "game_addresses.h"
#include "safe_memory.h"
#include <windows.h>
#include <atomic>
#include <cstdint>
#include <cstring>

namespace sendq {

constexpr uint32_t kRingSize = 64;   // ClientRequest::Framework (CDAL 336, rva 0x73F0CB0 in 3850): addr::g_framework

struct Packet { uint16_t id; uint16_t size; uint8_t data[32]; };
inline Packet g_ring[kRingSize];
inline std::atomic<uint32_t> g_written{0};   // packets pushed into the ring so far (written on a game thread)
inline uint32_t g_read = 0;                  // only Parley's worker thread touches this

using Unlock = uint64_t (*)(void*);
inline Unlock g_unlock = nullptr;
inline void* g_queue = nullptr;
inline uintptr_t* g_slot = nullptr;          // slot 2 of the original vtable (swapped)
inline const void* g_lastAllocation = nullptr;

inline bool SafeRead(const void* from, void* to, size_t n) { return safemem::Copy(from, to, n); }

// Observe runs while the game holds the queue's lock, so its reads must be quick: under MSVC they are guarded by
// structured exception handling (no system call); with other compilers, the VirtualQuery-checked copy.
#if defined(_MSC_VER)
inline bool FastRead(const void* from, void* to, size_t n) {
    __try {
        memcpy(to, from, n);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
}
#else
inline bool FastRead(const void* from, void* to, size_t n) { return safemem::Copy(from, to, n); }
#endif

inline uint64_t Observe(void* q) {
    if (q != g_queue) return g_unlock(q);
    // Still locked: the tail is the request that was just pushed (or an old one, if a pop is unlocking).
    uintptr_t tail = 0, allocation = 0, buffer = 0;
    if (FastRead((uint8_t*)q + 0x50, &tail, 8) && tail && FastRead((void*)tail, &allocation, 8) && allocation &&
        (const void*)allocation != g_lastAllocation && FastRead((void*)(allocation + 0x8000), &buffer, 8) && buffer) {
        g_lastAllocation = (const void*)allocation;
        uint8_t header[8];
        if (FastRead((void*)buffer, header, 8)) {
            const uint32_t i = g_written.load(std::memory_order_relaxed);
            Packet& p = g_ring[i % kRingSize];
            p.id = (uint16_t)(header[3] | (header[4] << 8));
            p.size = (uint16_t)(header[6] | (header[7] << 8));
            const size_t n = p.size < sizeof p.data ? p.size : sizeof p.data;
            if (!FastRead((void*)(buffer + 8), p.data, n)) std::memset(p.data, 0, sizeof p.data);
            g_written.store(i + 1, std::memory_order_release);
        }
    }
    return g_unlock(q);
}

// Installs the observer, or follows a new queue if the game recreated it. Call it every few seconds from the worker
// thread. Returns a log line when something changed, nullptr otherwise.
inline const wchar_t* Install() {
    const uintptr_t base = (uintptr_t)GetModuleHandleW(nullptr);
    uintptr_t fw = 0, q1 = 0, q = 0, vt = 0;
    if (!addr::SendQueueReady()) return nullptr;
    if (!SafeRead((void*)addr::g_framework.address, &fw, 8) || !fw) return nullptr;
    if (!SafeRead((void*)(fw + 0xE0), &q1, 8) || !q1) return nullptr;
    if (!SafeRead((void*)q1, &q, 8) || !q) return nullptr;
    if (!SafeRead((void*)q, &vt, 8) || !vt) return nullptr;
    if (vt < base || vt > base + 0x14000000) return L"send queue: vtable outside the executable; observer not installed";
    if (g_slot) {   // already installed: just follow the current queue
        if ((void*)q != g_queue) { g_queue = (void*)q; return L"send queue: following a new queue"; }
        return nullptr;
    }
    uintptr_t* slot = (uintptr_t*)(vt + 2 * 8);
    uintptr_t current = 0;
    if (!SafeRead(slot, &current, 8) || current < base || current > base + 0x14000000)
        return L"send queue: unexpected unlock slot; observer not installed";
    g_unlock = (Unlock)current;
    g_queue = (void*)q;
    DWORD old = 0;
    if (!VirtualProtect(slot, 8, PAGE_READWRITE, &old)) return L"send queue: VirtualProtect failed";
    InterlockedExchangePointer((void**)slot, (void*)&Observe);
    VirtualProtect(slot, 8, old, &old);
    g_slot = slot;
    return L"send queue: observer installed";
}

}  // namespace sendq
