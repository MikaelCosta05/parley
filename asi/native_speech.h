// Native lines and AI events through an NPC's ClientAiActorComponent. The addresses come from game_addresses.h
// (CDAL and Parley's site pack, or the ones known for game build 1.0.0.3850); the RVAs below are those of 3850.
//
// Found on 2026-12-05 with data watchpoints while Elowen said an affection line:
// - pa::ClientAiActorComponent (vtable rva 0x5b57d80) = [[actor+0x68]+0x58], where actor is the
//   ClientNormalInGameActor that BSX exposes as "actor" (its key is at actor+0x60).
// - Virtual slot 94 (+0x2f0) = request dialogue(component, u16 type, u16 param, 0), the same call the frame event
//   ClientFrameEventShowAIDialog makes (0x80f060). The body is virtualized; it queues {time, type, param} on the
//   component (+0x850, count +0x858) and the component update (0xa81440) makes the actor speak through the
//   GamePlayDialogManager. type = row of aidialogtypeinfo (0 Hello, 3 Hello_Married, 4 Thank, 9 Glance...); the actor
//   picks the recorded line for its own voice (aidialogstringinfo). param is 0xFFFF.
// - Calling slot 94 straight from Parley's worker thread works: the component queue is only touched by dialogue
//   requests and by the AI update task, both rare. (Deferring the call to ClientAIStateUpdateTask does not work:
//   that task only runs on demand.)
#pragma once
#include <windows.h>
#include <cstdint>
#include <cstring>
#include "game_addresses.h"
#include "safe_memory.h"

namespace speech {

using Fn4 = uint64_t (*)(void*, uint64_t, uint64_t, uint64_t);
inline Fn4 g_requestDialogue = nullptr;

inline bool ReadPtr(uintptr_t address, uintptr_t& out) {
    out = 0;
    return safemem::Copy((const void*)address, &out, 8);
}

// The actor's ClientAiActorComponent, or 0 if the actor or its component is not what this build should have.
inline uintptr_t AiComponent(uintptr_t actor) {
    uintptr_t holder = 0, comp = 0, vt = 0;
    if (!actor || !addr::g_aiVtable.address || !ReadPtr(actor + 0x68, holder) || !holder ||
        !ReadPtr(holder + 0x58, comp) || !comp || !ReadPtr(comp, vt) || vt != addr::g_aiVtable.address)
        return 0;
    return comp;
}

// Takes the request function resolved in game_addresses.h. Returns a log line, or nullptr if it was already enabled.
inline const wchar_t* Enable() {
    if (g_requestDialogue) return nullptr;
    if (!addr::SpeechReady()) return L"native lines: game addresses not available; disabled";
    g_requestDialogue = (Fn4)addr::g_requestDialogue.address;
    return L"native lines: enabled (ClientAiActorComponent slot 94)";
}

// Asks the actor to say a native line of the given aidialogtypeinfo type. Returns a log line.
inline const wchar_t* Request(uintptr_t actor, uint16_t type, uint16_t param) {
    if (!g_requestDialogue) return L"native lines: disabled";
    const uintptr_t comp = AiComponent(actor);
    if (!comp) return L"native lines: the actor's AI component was not found";
    g_requestDialogue((void*)comp, type, param, 0);
    return L"native lines: request delivered to the AI component";
}

// ---- AI events (gestures and reactions), found on 2026-12-05 ----
// Events live in aieventtableinfo (1033; e.g. OnSequencer_ActionOnce_Hello = 1606809904). Slot 51 of the
// ClientAiActorComponent (0xa7f990) queues an event on the component (+0x7a0, 0xc8-byte entries: time, event, flag)
// under the owner's lock: enqueue(comp, &result, delay, &event, flag). Callers that send a "plain" event (0x9b28a7,
// 0xd0532c) do: key = {0xFFFF, hash, tail}; constructor 0x19e8f90(&event, &key); slot51(comp, &result, 0, &event, 0).
// The tail comes from 0x2363c20(hash) (CDAL ID 2754, a table lookup with no side effects), as in ClientFrameEventAIEvent
// (0x948120). The event is 0xb8 bytes and allocates nothing. The code bytes are checked before every call.
// The first bytes of the three functions are checked again before every call (game_addresses.h, kExpectedBytes).
inline bool StillThere(const addr::Site& s, const char* name) {
    const addr::ExpectedBytes* k = addr::FindExpectedBytes(name);
    return s.address && k && addr::BytesAt(s.address, k->bytes, 12);
}

// Sends the actor the AI event with the given hash (aieventtableinfo.key_hash), delayed by `delay` ms on the game clock
// (EnqueueEvent calls GameClock::GetMilliseconds, CDAL ID 333, and adds `delay`; 0 = now). Returns a log line.
inline const wchar_t* SendAiEvent(uintptr_t actor, uint32_t hash, uint64_t delay) {
    if (!addr::EventsReady()) return L"AI events: game addresses not available; nothing sent";
    if (!StillThere(addr::g_eventConstruct, "AiEvent::Construct") || !StillThere(addr::g_eventTail, "AiEvent::Tail") ||
        !StillThere(addr::g_enqueueEvent, "AiActorComponent::EnqueueEvent"))
        return L"AI events: unexpected code; nothing sent";
    const uintptr_t comp = AiComponent(actor);
    if (!comp) return L"AI events: the actor's AI component was not found";
    const uintptr_t enqueue = addr::g_enqueueEvent.address;
    using FnTail = uint32_t (*)(uint32_t);
    using FnConstructor = void* (*)(void*, const void*);
    using FnEnqueue = void* (*)(void*, void*, uint64_t, void*, uint8_t);
    // The tail is 0xFFFFFFFF for every event in the table (key_tail); that is not an error.
    const uint32_t tail = ((FnTail)addr::g_eventTail.address)(hash);
    alignas(16) uint32_t key[4] = {0xFFFF, hash, tail, 0};
    alignas(32) uint8_t event[0x100] = {};
    alignas(16) uint8_t result[16] = {};
    ((FnConstructor)addr::g_eventConstruct.address)(event, key);
    // The constructor resolves the hash (0x1a0c310) and stores the event index at +0xC; 0xFFFF = unknown hash.
    uint16_t index = 0xFFFF;
    memcpy(&index, event + 0xC, 2);
    if (index == 0xFFFF) return L"AI events: hash not found in the game's event table";
    ((FnEnqueue)enqueue)((void*)comp, result, delay, event, 0);
    return L"AI events: event queued on the AI component";
}

}  // namespace speech
