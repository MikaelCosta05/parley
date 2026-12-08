// Observer of outgoing client -> server packets via CDAL's shared hook manager on ClientRequest::SendPacket.
//
// ClientRequest::SendPacket(Framework* rcx, int32_t* result rdx, uint32_t session r8d, const uint8_t* packet r9,
//                           uint16_t byte_count [rsp+0x28], uint8_t outer_flag [rsp+0x30], uint16_t selector [rsp+0x38])
// copies the packet bytes [u16 id][u8 route][u16 payload_size][payload...] into a queue allocation.
// Observing it through cdal_hook_function_id joins CDAL's ordered hook chain alongside BSX and other mods,
// avoids modifying any queue vtable slot, and records the hook in CDAL/hooks.log.
//
// This is how the Ctrl-menu "Talk" item reaches Parley: choosing it sends InteractionPreemptionStep (id 0xA51).
#pragma once
#include "game_addresses.h"
#include "safe_memory.h"
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <string>

namespace sendq {

constexpr uint32_t kRingSize = 64;

struct Packet { uint16_t id; uint16_t size; uint8_t data[32]; };
inline Packet g_ring[kRingSize];
inline std::atomic<uint32_t> g_written{0};   // packets observed so far (written on the game's sender thread)
inline uint32_t g_read = 0;                  // only Parley's worker thread touches this

using SendPacketFn = int32_t* (*)(void* framework, int32_t* result, uint32_t sessionIndex,
                                  const uint8_t* packet, uint16_t byteCount,
                                  uint8_t outerFlag, uint16_t selector);
inline SendPacketFn g_origSendPacket = nullptr;
inline uint32_t g_hookHandle = 0;
inline bool g_installed = false;

// FastRead runs on the caller's thread during SendPacket: under MSVC it uses SEH with no syscall;
// with other compilers, the VirtualQuery-checked copy.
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

inline int32_t* DetourSendPacket(void* framework, int32_t* result, uint32_t sessionIndex,
                                 const uint8_t* packet, uint16_t byteCount,
                                 uint8_t outerFlag, uint16_t selector) {
    if (packet && byteCount >= 5) {
        uint8_t header[5]{};
        if (FastRead(packet, header, sizeof header)) {
            const uint16_t id = static_cast<uint16_t>(header[0] | (header[1] << 8));
            const uint16_t payloadSize = static_cast<uint16_t>(header[3] | (header[4] << 8));
            const uint32_t i = g_written.load(std::memory_order_relaxed);
            Packet& p = g_ring[i % kRingSize];
            p.id = id;
            p.size = payloadSize;
            const size_t avail = std::min<size_t>({payloadSize, static_cast<size_t>(byteCount - 5), sizeof p.data});
            if (avail > 0) {
                if (!FastRead(packet + 5, p.data, avail)) std::memset(p.data, 0, sizeof p.data);
            }
            g_written.store(i + 1, std::memory_order_release);
        }
    }
    return g_origSendPacket(framework, result, sessionIndex, packet, byteCount, outerFlag, selector);
}

// Installs the CDAL function hook on ClientRequest::SendPacket once. Returns true on success.
inline bool Install(std::string* errOut = nullptr) {
    if (g_installed) return true;
    if (!addr::SendPacketReady()) {
        if (errOut) *errOut = "ClientRequest::SendPacket not resolved by CDAL";
        return false;
    }
    addr::HookOptions opts{sizeof(addr::HookOptions), "Parley", 0};
    const int rc = addr::g_cdal.hookFunctionId(
        addr::g_sendPacketId, reinterpret_cast<void*>(&DetourSendPacket),
        reinterpret_cast<void**>(&g_origSendPacket), &opts, &g_hookHandle);
    if (rc != 0 || !g_origSendPacket) {
        if (errOut) {
            const char* e = addr::g_cdal.lastError ? addr::g_cdal.lastError() : nullptr;
            *errOut = (e && *e) ? e : ("cdal_hook_function_id failed (" + std::to_string(rc) + ")");
        }
        return false;
    }
    g_installed = true;
    return true;
}

}  // namespace sendq
