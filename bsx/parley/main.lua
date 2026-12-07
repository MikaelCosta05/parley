-- Parley - NPC Dialogue Framework for Crimson Desert: the dialogue engine (BSX script, safe mode).
-- Author: Mikael0. Version 0.5.2.
--
-- Packs: data/packs/<pack>/dialogue.json, a compact copy that Parley.asi mirrors from bin64\Parley\packs\<pack>\
-- (the voice files stay there and Parley.asi plays them). Pack format: docs/PACK_FORMAT.md.
--
-- Files in data/ shared with Parley.asi (a BSX script can only read and write its own data/ folder):
--   screen.txt       engine -> ASI   what the dialogue window or Parley's prompt shows (key=value lines)
--   choice.txt       ASI -> engine   the player's answer: id=<screen id>, option=<1..n; 0 = left with Esc>
--   prompt_pos.txt   engine -> ASI   where Parley's prompt is pinned on screen: "x,y,visible" (0..1)
--   talk_key.txt     ASI -> engine   a talk key (Parley's prompt key or a "Talk" item key) was pressed and swallowed
--   interaction.txt  ASI -> engine   "<interaction key> <target key>" per line, seen in the game's send queue
--   speak.txt        engine -> ASI   native line: "actor_hex type param"
--   ai_event.txt     engine -> ASI   AI event (gesture): "actor_hex hash"
--   voice.txt        engine -> ASI   pack voice: "actor_hex types volume [x y z]", then "<pack>/<file>"
--   reload.txt       ASI -> engine   the packs changed: reload them
--   asi_status.txt   ASI -> engine   Parley.asi version, game build and whether its native features are on
--   open.txt, gesture.txt            test triggers for pack authors (docs/PACK_FORMAT.md)
--   inspect.txt -> inspected.txt     inspect mode for pack authors: names of the NPCs the player targets
--   state.json                       engine state for automated tests, written only while test_mode.txt exists
-- BSX counts every file in data/ against a 4 MiB quota (one oversized log once shut the script down), so only small
-- command files are written here; the log goes to bsx.log.
--
-- BSX bus events: "parley.choice" {pack, npc, node, option, text, goto} and "parley.end" {pack, npc, reason}.

local VERSION = "0.5.2"
local OPEN_RANGE = 4           -- m: Parley's own prompt (and its key) works within this range
local TALK_RANGE = 5           -- m: the "Talk" item keys are armed within this range (the game's quick prompt
                               --    appears a little farther away than OPEN_RANGE)
local CLOSE_RANGE = 10         -- m: farther than this for CLOSE_DELAY seconds in a row, the conversation closes
local CLOSE_DELAY = 2
local LOOSE_RANGE = 8          -- m: loose lines (on_approach, after_combat)
local LOOSE_INTERVAL = 20      -- s between loose lines
local TALK_ITEM_KEY = 1950001  -- interaction key of the "Talk" item added by the "Parley - Base" data mod
local PROMPT_HEIGHT = 1.5      -- m above the feet: where Parley's prompt is pinned (chest)
local HEAD_HEIGHT = 1.67       -- m above the feet: where Parley.asi looks for the NPC's sound object (mouth)

local clock = 0                -- seconds since the script started (0.25 per tick)
local packs = {}               -- pack name -> pack
local packByNpc = {}           -- character name -> pack
local convo = nil              -- the open conversation (see openConversation)
local nextId = 1000            -- screen ids; a stale choice.txt is deleted at load
local lastLooseLine = -1e9
local greeted = {}             -- character name -> true (on_approach already tried during this approach)
local inBattle = false
local nearest = nil            -- nearest pack NPC: {name, distance, pack, key, x, y, z, yaw, actor}
local nativeOk = nil           -- from asi_status.txt; false = Parley.asi turned its game-dependent features off
local promptKey = "F"          -- key shown in Parley's prompt (asi_status.txt "prompt_key", else the default)

local function log(text) bsx.log("parley: " .. text) end

-- ---- per-save variables (one namespace per pack) ------------------------------------------------
local function saveKey(pack, var)
    if var:find(":") then return "parley." .. var:gsub(":", ".") end   -- "other_pack:var"
    return "parley." .. pack.name .. "." .. var
end

-- Game hours counted from the start of the client's day counter (its epoch is unknown but stable), and the hour of
-- the day. nil if the game does not report the time.
local function gameHours()
    local ok, t = pcall(game.time)
    if ok and type(t) == "table" and t.day and t.hour then return t.day * 24 + t.hour + (t.minute or 0) / 60, t.hour end
    return nil
end

-- Seed for picking variants from the game clock (otherwise some Lua builds repeat the same sequence every session).
pcall(function()
    local t = game.time()
    math.randomseed(math.floor(((t.day or 0) * 24 + (t.hour or 0)) * 3600000 + (t.minute or 0) * 60000 +
                               (t.second or 0) * 1000 + (t.millisecond or 0)))
end)

local function readSaved(pack, var)
    local v, err = bsx.save.get(saveKey(pack, var))
    if err or v == nil then return 0 end
    return v
end

-- Automatic variables (read-only): _hour (game hour, 0-23), _hours_since (game hours since the last conversation
-- with this pack ended; 99999 if there was none) and _talks (conversations with this pack ended in this save).
local function readVar(pack, var)
    if var == "_hour" then
        local _, h = gameHours()
        return h or 0
    elseif var == "_hours_since" then
        local now, last = gameHours(), tonumber(readSaved(pack, "_last_talk")) or 0
        if not now or last == 0 then return 99999 end
        return math.max(0, math.floor(now - last))
    end
    return readSaved(pack, var)
end

local function writeVar(pack, var, value)
    local ok, err = bsx.save.set(saveKey(pack, var), value)
    if not ok then log("could not save " .. var .. ": " .. tostring(err)) end
end

-- Conditions: "var" (not 0), "!var", "var=value", "var!=value", "var>=n", "var<=n", "var>n", "var<n".
-- A list requires all of them.
local function test(pack, cond)
    if cond == nil then return true end
    if type(cond) == "table" then
        for _, c in ipairs(cond) do if not test(pack, c) then return false end end
        return true
    end
    cond = tostring(cond):gsub("%s", "")
    local negate, var = cond:match("^(!?)([%w_:%.]+)$")
    if var then
        local v = readVar(pack, var)
        local truthy = v ~= 0 and v ~= "" and v ~= "0"
        if negate == "!" then return not truthy end
        return truthy
    end
    local a, op, b = cond:match("^([%w_:%.]+)([!<>=]+)(.+)$")
    if not a then log("invalid condition in " .. pack.name .. ": " .. cond); return false end
    local v = readVar(pack, a)
    local nv, nb = tonumber(v), tonumber(b)
    if op == "=" or op == "==" then return tostring(v) == b or (nv and nb and nv == nb) or false end
    if op == "!=" then return not (tostring(v) == b or (nv and nb and nv == nb)) end
    if not (nv and nb) then return false end
    if op == ">=" then return nv >= nb end
    if op == "<=" then return nv <= nb end
    if op == ">" then return nv > nb end
    if op == "<" then return nv < nb end
    return false
end

-- Actions: "var=value", "var+=n", "var-=n".
local function run(pack, actions)
    if actions == nil then return end
    if type(actions) ~= "table" then actions = {actions} end
    for _, raw in ipairs(actions) do
        local action = tostring(raw):gsub("%s", "")
        local var, op, val = action:match("^([%w_:%.]+)([%+%-]?=)(.+)$")
        if not var then
            log("invalid action in " .. pack.name .. ": " .. action)
        elseif op == "=" then
            writeVar(pack, var, tonumber(val) or val)
        else
            local current = tonumber(readVar(pack, var)) or 0
            local n = tonumber(val) or 0
            writeVar(pack, var, op == "+=" and current + n or current - n)
        end
    end
end

-- ---- packs ----------------------------------------------------------------------------------------
local function loadPacks()
    packs, packByNpc = {}, {}
    local ok, entries = pcall(bsx.fs.list, "packs")
    if not ok or type(entries) ~= "table" then log("no packs in data/packs"); return end
    for _, entry in ipairs(entries) do
        -- bsx.fs.list returns folders with a trailing "/" (e.g. "my_pack/"); loose files are skipped.
        local name = entry:match("^(.-)/$")
        if name then
            local okRead, text, why = pcall(bsx.fs.read, "packs/" .. name .. "/dialogue.json")
            if not (okRead and text) then
                log("pack " .. name .. ": no readable dialogue.json (" .. tostring(why or text) .. ")")
            else
                local data, err = bsx.json.decode(text)
                if type(data) ~= "table" then
                    log("pack " .. name .. ": invalid JSON: " .. tostring(err))
                elseif type(data.nodes) ~= "table" or type(data.npcs) ~= "table" then
                    log("pack " .. name .. ": missing \"npcs\" or \"nodes\"")
                else
                    if data.format ~= nil and data.format ~= 1 then
                        log("pack " .. name .. ": unknown format " .. tostring(data.format) .. " (expected 1)")
                    end
                    data.name = name
                    packs[name] = data
                    for _, npc in ipairs(data.npcs) do
                        local owner = packByNpc[npc]
                        if owner then
                            log("NPC " .. npc .. " is in packs " .. owner.name .. " and " .. name .. "; using " .. owner.name)
                        else
                            packByNpc[npc] = data
                        end
                    end
                    log(string.format("pack %s loaded (%d NPCs)", name, #data.npcs))
                end
            end
        end
    end
end

-- Parley.asi writes data/asi_status.txt when the game starts: "version=", "game_build=", "native=1/0" and, optionally,
-- "prompt_key=" (the PromptTalk key from Parley.ini). With native=0 (unsupported game build) the ASI does not run
-- native lines, AI events or mouth carriers, so the engine stops sending them; the window, Parley's prompt and voice
-- files still work.
local function readAsiStatus()
    if not bsx.fs.exists("asi_status.txt") then return false end
    local ok, text = pcall(bsx.fs.read, "asi_status.txt")
    if not ok or type(text) ~= "string" then return false end
    local status = {}
    -- Plain find, no pattern: BSX safe mode rejects patterns with several repeated items ("pattern too slow").
    for line in text:gmatch("[^\r\n]+") do
        local eq = line:find("=", 1, true)
        if eq then status[line:sub(1, eq - 1)] = line:sub(eq + 1) end
    end
    nativeOk = status.native ~= "0"
    local key = status.prompt_key and status.prompt_key:match("^%w$")
    if key then promptKey = key:upper() end
    log(string.format("Parley.asi %s, game build %s, native features %s", tostring(status.version),
                      tostring(status.game_build), nativeOk and "on" or "OFF"))
    if status.version and status.version ~= VERSION then
        log("warning: Parley.asi " .. status.version .. " and engine " .. VERSION .. " are different versions")
    end
    if not nativeOk then
        log("unsupported game build: Parley.asi turned off native lines, gestures and mouth movement")
    end
    return true
end

-- ---- native lines ----------------------------------------------------------------------------------
-- A node with "native_line": "<type>" makes the NPC say one of the game's recorded lines of that dialogue type
-- (aidialogtypeinfo), with the game's own voice, subtitle and lip sync; the game picks the line recorded for her voice
-- (aidialogstringinfo). Parley.asi reads data/speak.txt ("actor_hex type param") and queues the request on the NPC's
-- AI component. If her voice has no line of that type, she stays silent.
local DIALOG_TYPES = {
    Hello = 0, Hello_Guest = 1, Hello_Affinity = 2, Hello_Married = 3, Thank = 4, Light_Thank = 5, Bump = 6,
    Bump_Angry = 7, Dead = 8, Glance = 9, Glance_Weak = 10, CheerUp = 11, CheerUpEND = 12, Blame = 13,
    BindBack = 14, Warning = 15, Light_Warning = 16, BattleIng = 17, BattleIng_Graymane = 18, BattleStart = 19,
    BattleStart_Graymane = 20, BattleIng_Reoccupation_Win = 21, BattleIng_Reoccupation_Lose = 22, Detect = 23,
    Give = 24, Friendly_Hello = 25, Raining = 26, Surprise = 27, SafeZone = 28, SafeZone_Protect = 29,
    Shop_Sell = 30, Shop_Sequencer = 31, Beggar = 32, Guard = 33, CatchedCriminal = 34, Reaction_Yes = 35,
    Reaction_WillDo = 36, Reaction_Wait = 37, Reaction_Understood = 38, Reaction_ISee = 39, Reaction_No = 40,
    Reaction_Aware = 41, Reaction_Warn = 42, Reaction_Sorry = 43, Reaction_Question_Situation = 44,
    Reaction_Question_Person = 45, Reaction_Question_Object = 46, Reaction_Prompt = 47, Reaction_Give = 48,
    Reaction_NoWorries = 49, Reaction_AreYouOk = 50, Reaction_WhatARelief = 51, Reaction_Soothing = 52,
    Reaction_MiniGameLeave = 53, Reaction_MiniGame_rockpapersci = 54, Reaction_MiniGame_etc = 55,
    Reaction_etc = 56, Reaction_DLC_Ocean = 57, Reply_Accept = 58, Reply_No = 59, Reply_Wait = 60, Waiting = 61,
    Reply_following = 62, Dev = 63, Ejecte = 64, Expel = 65, Reaction_Attack = 66, Reaction_Hit = 67,
    Reaction_Hit_Down = 68, Reaction_RunFast = 69, Reaction_Parkour = 70, Reaction_Drowning = 71,
    Reaction_VacuumCleaner_Catch = 72, Reaction_Umbrella_Stt = 73, Reaction_Umbrella_Ing = 74,
    Reaction_Umbrella_End = 75, Reaction_Skateboard_Stt = 76, Reaction_Skateboard_Ing = 77,
    Reaction_Skateboard_End = 78, PlayerCall = 79, StopCall = 80, FarCall = 81, PlayerRequest = 82,
    RaceLosing = 83, RaceWinning = 84, ActionPoint_Once_Near = 85, ActionPoint_Loop = 86, MiniGame_Start = 87,
    MiniGame_Idle = 88, MiniGame_Win = 89, MiniGame_Lose = 90, MiniGame_NoEntry = 91, MiniGame_Win_Congrats = 92,
    MiniGame_Horse_Race = 93, MiniGame_Seotda_Idle = 94, MiniGame_Seotda_Shuffle = 95, MiniGame_Seotda_Win = 96,
    MiniGame_Seotda_Fake_Catch = 97, MiniGame_Seotda_Fake_Catch_Success = 98, MiniGame_Seotda_Fake_Catch_Fail = 99,
    Management_Waiting = 100, Management_Contentment = 101, Management_Dissatisfaction = 102,
    Management_Waiting_Pub = 103, Management_Contentment_Pub = 104, Management_Dissatisfaction_Pub = 105,
    Management_Worker_Waiting = 106, Management_Worker_CheerUp = 107, Management_Worker_Contentment = 108,
    Management_Worker_Hello = 109, Management_Worker_Flattery = 110, Social_ToiletGoing = 111,
    Social_ToiletIn = 112, Social_Mirth = 113, Social_Hungry = 114, Social_Stuffed = 115, Social_Thirst = 116,
    Social_Quench = 117, Social_Sleepiness = 118, Social_Alertness = 119, VoyageDeparture = 120,
    VoyageArrival = 121, VoyageIng = 122, VoyageTyphoon = 123, VoyageSighting = 124, VoyageFishing = 125,
    VoyageDeparture_Player = 126, VoyageArrival_Player = 127, VoyageIng_Player = 128, VoyageTyphoon_Player = 129,
    VoyageSighting_Player = 130, VoyageFishing_Player = 131, Affinity_Character = 132, Affinity_Faction = 133,
    Affinity_Node = 134, Affinity_Animal = 135, Affinity_Enemy = 136, Affinity_Riding = 137,
    Affinity_Discover = 138, Affinity_Item = 139, Affinity_Collection = 140, Affinity_Craftingrecipe = 141,
    Affinity_Quest = 142, Affinity_Visione_chip = 143, Affinity_Max = 144, Affinity_High = 145, Affinity_Mid = 146,
    Affinity_Low = 147, Affinity_Negative = 148, MarryMe = 149, MarryYou = 150, Hug = 151,
    Love_TalkTopic_Lyseleah_I = 152, Love_TalkTopic_Lyseleah_II = 153, Love_TalkTopic_Lyseleah_III = 154,
    Love_TalkTopic_Lyseleah_IV = 155, Love_TalkTopic_Lyseleah_V = 156, Love_Success_Lyseleah_I = 157,
    Love_Success_Lyseleah_II = 158, Love_Success_Lyseleah_III = 159, Love_Success_Lyseleah_IV = 160,
    Love_Success_Lyseleah_V = 161, Love_TalkTopic_Bari_I = 162, Love_TalkTopic_Bari_II = 163,
    Love_TalkTopic_Bari_III = 164, Love_TalkTopic_Bari_IV = 165, Love_TalkTopic_Bari_V = 166,
    Love_Success_Bari_I = 167, Love_Success_Bari_II = 168, Love_Success_Bari_III = 169, Love_Success_Bari_IV = 170,
    Love_Success_Bari_V = 171, Love_TalkTopic_Areciel_I = 172, Love_TalkTopic_Areciel_II = 173,
    Love_TalkTopic_Areciel_III = 174, Love_TalkTopic_Areciel_IV = 175, Love_TalkTopic_Areciel_V = 176,
    Love_Success_Areciel_I = 177, Love_Success_Areciel_II = 178, Love_Success_Areciel_III = 179,
    Love_Success_Areciel_IV = 180, Love_Success_Areciel_V = 181, Love_TalkTopic_Elowen_I = 182,
    Love_TalkTopic_Elowen_II = 183, Love_TalkTopic_Elowen_III = 184, Love_TalkTopic_Elowen_IV = 185,
    Love_TalkTopic_Elowen_V = 186, Love_Success_Elowen_I = 187, Love_Success_Elowen_II = 188,
    Love_Success_Elowen_III = 189, Love_Success_Elowen_IV = 190, Love_Success_Elowen_V = 191
}

-- Actors arrive as Lua numbers (exact up to 2^53); string.format("%X") is not reliable above 32 bits on every Lua
-- build, so the hex is built by hand.
local function hex(v)
    v = tonumber(v) or 0
    if v <= 0 then return nil end
    local s = ""
    while v > 0 do
        local d = v % 16
        s = string.sub("0123456789ABCDEF", d + 1, d + 1) .. s
        v = (v - d) / 16
    end
    return s
end

local function speakNative(kind)
    local actor = (convo and convo.actor) or (nearest and nearest.actor)
    if kind == nil or kind == false or not hex(actor) or nativeOk == false then return false end
    local n = type(kind) == "number" and kind or tonumber(kind) or DIALOG_TYPES[tostring(kind)]
    if not n then log("native_line: unknown dialogue type \"" .. tostring(kind) .. "\""); return false end
    local ok, res = pcall(bsx.fs.write, "speak.txt", string.format("%s %d 65535\n", hex(actor), math.floor(n)))
    return ok and res ~= false
end

-- ---- gestures --------------------------------------------------------------------------------------
-- Gestures and reactions are the game's AI events (aieventtableinfo). A node with "gesture": "<event>" sends the
-- event to the NPC when the node is shown; Parley.asi reads data/ai_event.txt ("actor_hex hash") and queues it on her
-- AI component. If her AI does not handle the event, nothing happens. Accepts a short name (GESTURES), a full event
-- name with or without "On" (e.g. "Sequencer_ActionOnce_Hello") or the hash. The list leaves out events that move,
-- kill or change quest phases.
local AI_EVENTS = {
    OnReactPartyHello = 4117688979, OnReaction_PCSalute = 157474026, OnTalkTree_Start = 4060742657,
    OnThanksToTarget = 2387704038, OnInteraction_Dialog_Start = 3107521171, OnInteraction_Dialog_End = 3061643489,
    OnDialogRequest_Success = 1031888909, OnQuestDialogStart = 429314992, OnAttractDialog_Start = 1033702641,
    OnAttractDialog_End = 1404410868, OnDialog_Cancel = 2159837163, OnFreeTalkedToNpc = 2922857571,
    OnReceiveFreeTalkFromNpcStart = 2556521209, OnReceiveFreeTalkFromNpcEnd = 2838127697,
    OnDuelCrowdCheering = 1758359417, OnSequencer_StnadUp = 792320566, OnSequencer_ItemWait = 84836570,
    OnSequencer_AiEnd = 2717588793, OnSequencer_AiEnd_IdleAction = 2947399531, OnSequencer_AiEnd_Wait = 56272569,
    OnSequencer_Wait = 1102944327, OnSequencer_Wait_NoReturn = 4247395506, OnSequencer_Crowd = 2037029101,
    OnSequencer_Wait_NearGround = 3567481899, OnSequencer_CrowdLookAt = 3521854609, OnSequencer_Warning = 804161757,
    OnSequencer_Nervous = 3817325335, OnSequencer_CheerUp = 4217521659, OnSequencer_Wait_QuestDialog = 596718030,
    OnSequencer_TargetWait = 3887813726, OnSequencer_TargetCrowd = 1269068823, OnSequencer_TargetTalk = 3674444763,
    OnSequencer_TargetCall = 1901532312, OnSequencer_TargetWarning = 1551475823, OnSequencerRewardWait = 153920032,
    OnSequencer_Begging = 1788087932, OnExtraReaction_CrowdWait_Gathering = 2366600682,
    OnExtraReaction_Warning_Fixed = 83992464, OnExtraReaction_CheerUp_Once = 3994310600,
    OnExtraReaction_CheerUpEnd_Once = 1787871368, OnExtraReaction_CheerUpLightEnd_Once = 547665835,
    OnExtraReaction_Thanks_Once_Fixed = 1326608515, OnExtraReaction_CheerUp_Loop = 2647919740,
    OnExtraReaction_CheerUpEnd_Loop = 3843352016, OnExtraReaction_CheerUpLightEnd_Loop = 3368865816,
    OnExtraReaction_Thanks_Loop_Fixed = 1965976314, OnExtraReaction_AllyCheerEnemyFear = 2703582196,
    OnExtraReaction_End_Disperse = 4220584127, OnExtraReaction_End_CheerUp = 1189491035,
    OnExtraReaction_End_CheerUpEnd = 531537958, OnExtraReaction_End_CheerUpLightEnd = 495261184,
    OnChangeReaction_Crowd_Loop = 4043925653, OnChangeReaction_CheerUp_Loop = 58595759,
    OnChangeReaction_CheerUpLight_Loop = 1505264116, OnChangeReaction_CheerUpEnd_Loop = 1068252613,
    OnChangeReaction_Thanks_Loop = 1355194069, OnChangeReaction_Warning_Loop = 2296519327,
    OnSequencer_CheerUp_Loop = 3443749869, OnSequencer_CheerUpEnd_Loop = 704808074,
    OnSequencer_CheerUpLightEnd_Loop = 3008089814, OnSequencer_Thanks_Loop_Fixed = 1865153253,
    OnSequencerReactFear = 515189347, OnSequencerReactFearContinue = 2334777880,
    OnSequencer_ActionOnce_Angry = 926398185, OnSequencer_ActionOnce_Thanks = 3130853860,
    OnSequencer_ActionOnce_Hello = 1606809904, OnSequencer_ActionOnce_Blame = 959468266,
    OnSequencerTargetNearEmotionAction = 960782754, OnSequencerTargetNearAround = 3503588145
}
local GESTURES = {
    wave = "OnSequencer_ActionOnce_Hello",     -- waves
    thank = "OnSequencer_ActionOnce_Thanks",   -- joins the hands and bows the head
    angry = "OnSequencer_ActionOnce_Angry",    -- annoyed arm gesture
    point = "OnSequencer_ActionOnce_Blame",    -- points at the player
    talk = "OnSequencer_TargetTalk",           -- stands still and talks (feet, head, arms) until "stop"
    stop = "OnSequencer_AiEnd",                -- leaves the sequence state and returns to her routine
}
-- One event at a time: Parley.asi deletes data/ai_event.txt when it reads it; the next one goes out only after that
-- and at least 1 s later.
local gestureQueue, nextGestureAt = {}, 0
local function gesture(event, actor)
    actor = actor or (convo and convo.actor) or (nearest and nearest.actor)
    if event == nil or event == false or not hex(actor) or nativeOk == false then return false end
    local name = tostring(event)
    name = GESTURES[name] or name
    local h = type(event) == "number" and event or tonumber(name) or AI_EVENTS[name] or AI_EVENTS["On" .. name]
    if not h then log("gesture: unknown event \"" .. tostring(event) .. "\""); return false end
    gestureQueue[#gestureQueue + 1] = {line = hex(actor) .. " " .. string.format("%.0f", h), name = tostring(event)}
    return true
end
local function sendGestures()
    if #gestureQueue == 0 or clock < nextGestureAt or bsx.fs.exists("ai_event.txt") then return end
    local g = table.remove(gestureQueue, 1)
    pcall(bsx.fs.write, "ai_event.txt", g.line .. "\n")
    log("gesture " .. g.name)
    nextGestureAt = clock + 1
end

-- ---- voice files -------------------------------------------------------------------------------------
-- Parley.asi plays the pack's WAV (data/voice.txt), because BSX counts the files in data/ against its quota; the
-- voices stay in bin64\Parley\packs\<pack>\. With the voice, the ASI asks the NPC for native "carrier" lines with her
-- own sound muted, only for their face animation, until the voice ends. "auto" lets the ASI pick the carriers; the
-- pack's data mod makes sure those lines have a face animation for the voice of each pack NPC and blanks their text.
-- "mouth" on the node or the pack changes the list (dialogue type numbers or names); false turns the mouth off.
-- "volume" (default 1) on the node or the pack.
local function mouthTypes(pack, node)
    if node.mouth == false or pack.mouth == false then return "-" end
    local m = node.mouth or pack.mouth or "auto"
    if m == "auto" then return "auto" end
    local items = {}
    if type(m) == "table" then
        items = m
    else
        for item in tostring(m):gmatch("[^,%s]+") do items[#items + 1] = item end
    end
    local out = {}
    for _, item in ipairs(items) do
        local n = tonumber(item) or DIALOG_TYPES[tostring(item)]
        if n then
            out[#out + 1] = string.format("%d", math.floor(n))
        else
            log("mouth: unknown dialogue type \"" .. tostring(item) .. "\" in " .. pack.name)
        end
    end
    return #out > 0 and table.concat(out, ",") or "auto"
end

local function playVoice(pack, node)
    if type(node) ~= "table" or not node.voice or node.voice == "" then return false end
    local actor = (convo and convo.actor) or (nearest and nearest.pack == pack and nearest.actor)
    local pos = ""
    if nearest and nearest.x then
        pos = string.format(" %.2f %.2f %.2f", nearest.x, nearest.y + HEAD_HEIGHT, nearest.z)
    end
    local ok, res = pcall(bsx.fs.write, "voice.txt", (hex(actor) or "0") .. " " .. mouthTypes(pack, node) .. " " ..
                          string.format("%.2f", tonumber(node.volume or pack.volume) or 1) .. pos .. "\n" ..
                          pack.name .. "/" .. tostring(node.voice) .. "\n")
    return ok and res ~= false
end

-- ---- screen (Parley.asi) -----------------------------------------------------------------------------
local function clean(s) return (tostring(s or ""):gsub("[\r\n]", " ")) end

local currentPrompt = nil   -- "Key|Action" of Parley's own prompt while the window is closed, or nil
local talkArmed = false     -- a pack NPC with the "Talk" item is in range: the ASI swallows the item's keys
local screenRetry = nil     -- the last screen.txt write failed: the "open" to write again on the next update
local function writeScreen(open)
    local lines
    if open and convo then
        local pack = convo.pack
        lines = {"id=" .. convo.id, "open=1", "name=" .. clean(pack.display_name or pack.name),
                 "text=" .. clean(convo.text)}
        local t = pack.title
        if type(t) == "table" then t = table.concat(t, "|") end
        if t and t ~= "" then lines[#lines + 1] = "title=" .. clean(t) end
        for _, o in ipairs(convo.options) do lines[#lines + 1] = "option=" .. clean(o.text) end
        lines[#lines + 1] = "talk_armed=0"
    else
        lines = {"id=" .. nextId, "open=0"}
        if currentPrompt then
            lines[#lines + 1] = "prompt=" .. clean(currentPrompt)
            if nearest then lines[#lines + 1] = "prompt_name=" .. clean(nearest.pack.display_name or nearest.name) end
        end
        lines[#lines + 1] = "talk_armed=" .. (talkArmed and "1" or "0")
    end
    -- A write fails while any program has the file open (Parley.asi reading it, an antivirus scan): a lost screen
    -- would leave the conversation open with nothing on screen, so update() writes it again.
    local ok, res = pcall(bsx.fs.write, "screen.txt", table.concat(lines, "\n") .. "\n")
    if ok and res ~= false then
        if screenRetry ~= nil then log("screen.txt written on a retry") end
        screenRetry = nil
    else
        if screenRetry == nil then log("screen.txt not written (" .. tostring(res) .. "); trying again") end
        screenRetry = open and true or false
    end
end

local function close(reason)
    if not convo then return end
    log("conversation closed (" .. reason .. ")")
    -- automatic variables: _talks and the time of the last conversation, for _hours_since
    local pack = convo.pack
    writeVar(pack, "_talks", (tonumber(readSaved(pack, "_talks")) or 0) + 1)
    local now = gameHours()
    if now then writeVar(pack, "_last_talk", now) end
    bsx.bus.emit("parley.end", {pack = pack.name, npc = convo.npc, reason = reason})
    if convo.stance then gesture("stop", convo.actor) end
    convo = nil
    writeScreen(false)
end

-- Variants ("variants": list of {if, text, voice, gesture, ...}): picks one at random among those whose "if" passes,
-- not the one picked last time for this node (when there is another). The variant's fields override the node's;
-- with no valid variant, the node is used as it is.
local lastVariant = {}   -- ["pack/node"] = index of the variant picked last
local function pickVariant(pack, nodeName, node)
    if type(node.variants) ~= "table" or #node.variants == 0 then return node end
    local valid = {}
    for i, v in ipairs(node.variants) do
        if type(v) == "table" and test(pack, v["if"]) then valid[#valid + 1] = i end
    end
    if #valid == 0 then return node end
    local key = pack.name .. "/" .. nodeName
    if #valid > 1 then
        for k, i in ipairs(valid) do
            if i == lastVariant[key] then table.remove(valid, k); break end
        end
    end
    local i = valid[math.random(#valid)]
    lastVariant[key] = i
    local r = {}
    for k, v in pairs(node) do r[k] = v end
    for k, v in pairs(node.variants[i]) do if k ~= "if" then r[k] = v end end
    r.variants = nil
    return r
end

local function showNode(pack, nodeName)
    local base = pack.nodes[nodeName]
    if type(base) ~= "table" then
        log("node \"" .. tostring(nodeName) .. "\" does not exist in " .. pack.name)
        close("error")
        return
    end
    -- The conversation path (as in Skyrim): going to a new node always speaks it (a freshly picked variant and its
    -- "do" actions); going back to a node already on the path (the previous one or any above it) only shows the same
    -- text again, without voice, gesture or actions.
    local back = nil
    for i, name in ipairs(convo.path) do
        if name == nodeName then back = i; break end
    end
    local node
    if back then
        for i = #convo.path, back + 1, -1 do convo.path[i] = nil end
        node = convo.shown[nodeName] or base
    else
        node = pickVariant(pack, nodeName, base)
        convo.shown[nodeName] = node
        run(pack, node["do"])
    end
    local options = {}
    for _, o in ipairs(type(node.options) == "table" and node.options or {}) do
        if type(o) == "table" and test(pack, o["if"]) then options[#options + 1] = o end
    end
    if #options == 0 then options = {{text = pack.exit_text or "Goodbye.", ["end"] = true}} end
    nextId = nextId + 1
    convo.id, convo.node, convo.nodeName, convo.options = nextId, node, nodeName, options
    convo.text = node.text
    if not back then
        convo.path[#convo.path + 1] = nodeName
        if playVoice(pack, node) then
            -- own voice, with the mouth moved by muted native carriers; native_line is skipped
        elseif speakNative(node.native_line) then
            convo.text = nil   -- the game shows its own subtitle for the native line: no second one from Parley
        end
        gesture(node.gesture)
    end
    writeScreen(true)
end

local function firstNode(pack)
    for _, rule in ipairs(type(pack.entry) == "table" and pack.entry or {}) do
        if type(rule) == "table" and test(pack, rule["if"]) then return rule["goto"] or "start" end
    end
    return "start"
end

local function openConversation(pack, npc)
    if convo then return end
    -- path: node names from the first one to the current one; shown: node name -> the version shown (variant)
    convo = {pack = pack, npc = npc, actor = nearest and nearest.actor, path = {}, shown = {}}
    -- Stance: the NPC stops and keeps "talking" while the conversation is open; "stance": false turns it off.
    if pack.stance ~= false then convo.stance = gesture(pack.stance or "talk") end
    log("conversation opened with " .. npc .. " (" .. pack.name .. ")")
    showNode(pack, firstNode(pack))
end

local function readChoice()
    if not convo or not bsx.fs.exists("choice.txt") then return end
    local ok, text = pcall(bsx.fs.read, "choice.txt")
    pcall(bsx.fs.delete, "choice.txt")
    if not ok or type(text) ~= "string" then return end
    local id = tonumber(text:match("id=(%-?%d+)"))
    local n = tonumber(text:match("option=(%-?%d+)"))
    if id ~= convo.id or not n then return end
    if n == 0 then close("exit"); return end
    local o = convo.options[n]
    if not o then return end
    local pack = convo.pack
    log(string.format("choice: %s / %s -> \"%s\"", pack.name, convo.nodeName, tostring(o.text)))
    run(pack, o["do"])
    bsx.bus.emit("parley.choice", {pack = pack.name, npc = convo.npc, node = convo.nodeName,
                                   option = n, text = o.text, ["goto"] = o["goto"]})
    if o["goto"] and not o["end"] then showNode(pack, o["goto"]) else close("end") end
end

-- ---- world -----------------------------------------------------------------------------------------
local function scan()
    nearest = nil
    local list = game.actors.nearby(LOOSE_RANGE + 30, 64)
    if not list then return end
    for _, a in ipairs(list) do
        local pack = a.character_name and packByNpc[a.character_name]
        if pack then
            nearest = {name = a.character_name, distance = a.distance, pack = pack, key = a.key,
                       x = a.x, y = a.y, z = a.z, yaw = a.yaw_deg, actor = a.actor}
            return
        end
    end
end

-- Is the point (x, z) within maxDeg of where the player faces? The game's forward for a yaw is (-sin, -cos).
local FRONT_DEG = 50
local function inFront(p, x, z, maxDeg)
    if not (p and p.yaw_deg and x and z) then return false end
    local dx, dz = x - p.x, z - p.z
    local d = math.sqrt(dx * dx + dz * dz)
    if d < 0.01 then return true end
    local yaw = math.rad(p.yaw_deg)
    return (dx * -math.sin(yaw) + dz * -math.cos(yaw)) / d >= math.cos(math.rad(maxDeg))
end

-- The game's own target (game.world.target) needs [Lua] ServerCommands=1 in BSX.Lua.dll.ini, which is off by
-- default; without it (or when nothing is targeted) the pack NPC within OPEN_RANGE in front of the player counts as
-- targeted, so Parley's prompt works on a default BSX setup too.
local targetChecked = false
local function gameTarget()
    local ok, t, why = pcall(game.world.target)
    if not targetChecked and clock > 5 and not (why and tostring(why):find("not ready", 1, true)) then
        targetChecked = true
        if not ok then log("game.world.target unavailable (" .. tostring(t) .. "); using the NPC in front of the player")
        elseif t == nil and why then log("game.world.target unavailable (" .. tostring(why) .. "); using the NPC in front of the player")
        else log("game.world.target available") end
    end
    return ok and t or nil
end

local function targetedPackNpc()
    local t = gameTarget()
    local name = t and t.actor_key ~= 0 and t.actor and t.actor.character_name
    if name and packByNpc[name] then return name end
    if nearest and nearest.distance <= OPEN_RANGE and inFront(game.player_position(), nearest.x, nearest.z, FRONT_DEG) then
        return nearest.name
    end
    return nil
end

-- The NPC the player last targeted, and when: Parley's prompt needs her targeted now, its key within 1.5 s.
local focusAt, focusName = -1e9, nil
local function trackFocus()
    local name = targetedPackNpc()
    if name then focusAt, focusName = clock, name end
end

-- Opening by Parley's own prompt: the targeted pack NPC within OPEN_RANGE. blockedUntil keeps one key press from
-- opening twice (talk_key.txt and the BSX key event can both report it).
local blockedUntil = -1
local function tryOpen(source)
    if convo or clock < blockedUntil or not nearest or nearest.distance > OPEN_RANGE then return end
    if clock - focusAt > 1.5 or focusName ~= nearest.name then return end
    blockedUntil = clock + 1.5
    log("talk request for " .. nearest.name .. " (" .. source .. ")")
    openConversation(nearest.pack, nearest.name)
end

bsx.on("key", function(e)
    if not e.down or e['repeat'] or e.reset or e.gamepad then return end
    -- The prompt key only counts while Parley's prompt is on screen (Parley.asi normally swallows it and writes
    -- talk_key.txt; this covers the case where BSX still sees it). E stays with the game (Greet).
    if currentPrompt and e.virtual_key == string.byte(promptKey) then tryOpen("prompt key") end
end)

-- Parley's own prompt ("[F] Talk") for NPCs without the "Talk" item. Pack "prompt": false = off; a string = the action
-- text ("Talk", or "F|Talk": the key shown is always the one Parley.asi listens to, so the part before "|" is
-- replaced). Default: off when the NPC has the item (ctrl_menu not false), on otherwise.
local function promptText(pack)
    local p = pack.prompt
    if p == false then return nil end
    if p == nil or p == true then
        if p == nil and pack.ctrl_menu ~= false then return nil end
        p = "Talk"
    end
    p = tostring(p)
    local action = p:match("|(.*)$") or p
    if action == "" then action = "Talk" end
    return promptKey .. "|" .. action
end

local function looseLine(pack, line)
    if type(line) ~= "table" or convo or clock - lastLooseLine < LOOSE_INTERVAL then return false end
    if line["if"] and not test(pack, line["if"]) then return false end
    lastLooseLine = clock
    playVoice(pack, line)
    run(pack, line["do"])
    return true
end

-- ---- state for automated tests (data/state.json) -----------------------------------------------------
local function num(v) return v and string.format("%.2f", v) or "null" end
local function writeState()
    local p = game.player_position and game.player_position()
    local u = game.ui and game.ui.state and game.ui.state()
    local packCount = 0
    for _ in pairs(packs) do packCount = packCount + 1 end
    pcall(bsx.fs.write, "state.json", string.format(
        '{"version":"%s","clock":%s,"npc":%s,"distance":%s,"npc_pos":[%s,%s,%s],"npc_yaw":%s,"player":[%s,%s,%s],"player_yaw":%s,' ..
        '"focus":%s,"controls":%s,"conversation":%s,"node":%s,"packs":%d,"actor":%s}',
        VERSION, num(clock), nearest and ('"' .. nearest.name .. '"') or "null", num(nearest and nearest.distance),
        num(nearest and nearest.x), num(nearest and nearest.y), num(nearest and nearest.z),
        num(nearest and nearest.yaw), num(p and p.x), num(p and p.y), num(p and p.z), num(p and p.yaw_deg),
        targetedPackNpc() and "true" or "false", tostring(u and u.active_control_count or "null"),
        convo and "true" or "false", convo and ('"' .. tostring(convo.nodeName) .. '"') or "null",
        packCount, nearest and hex(nearest.actor) and ('"' .. hex(nearest.actor) .. '"') or "null"))
end

-- ---- prompt position on screen -----------------------------------------------------------------------
-- Parley.asi draws Parley's prompt pinned to the NPC (like the game's own "Interact"). For that, 10 times a second
-- while the prompt exists, the engine writes data/prompt_pos.txt with the NPC's chest on screen (x and y from 0 to 1).
-- The BSX drawing layer (bsx.draw) is not used: it is often turned off.
local lastPos = nil
local function updatePromptPos()
    if not currentPrompt or convo or not nearest or not nearest.key then
        if lastPos then lastPos = nil; pcall(bsx.fs.delete, "prompt_pos.txt") end
        return
    end
    if not (game.actors and game.actors.screen_bounds) then return end
    local ok, b = pcall(game.actors.screen_bounds, nearest.key, PROMPT_HEIGHT)
    -- Game window size from bsx.system.info() (it does not depend on the BSX drawing layer); bsx.ui.mouse() as backup.
    local okInfo, info = pcall(function() return bsx.system and bsx.system.info and bsx.system.info() end)
    local m = (okInfo and type(info) == "table" and info.viewport_w) and info
              or (bsx.ui and bsx.ui.mouse and bsx.ui.mouse())
    local vw, vh = m and m.viewport_w, m and m.viewport_h
    if not ok or type(b) ~= "table" or not vw or vw <= 0 or not vh or vh <= 0 then return end
    local nx, ny = b.cx / vw, (b.y + b.h * 0.30) / vh
    local visible = b.on_screen and 1 or 0
    if lastPos and math.abs(nx - lastPos[1]) < 0.002 and math.abs(ny - lastPos[2]) < 0.002
       and visible == lastPos[3] then return end
    lastPos = {nx, ny, visible}
    pcall(bsx.fs.write, "prompt_pos.txt", string.format("%.4f,%.4f,%d\n", nx, ny, visible))
end
bsx.every(100, function() pcall(updatePromptPos) end)

-- ---- main loop -------------------------------------------------------------------------------------
local function update()
    clock = clock + 0.25
    if screenRetry ~= nil then writeScreen(screenRetry) end
    local ps = game.player_state()
    if not ps or not ps.world_ready or game.in_cutscene() == true then
        if convo then close("cutscene") end
        return
    end
    scan()
    trackFocus()
    -- "Talk" item in the Ctrl menu ("Parley - Base" data mod): when the game sends the interaction request with the
    -- item's key, Parley.asi writes data/interaction.txt ("key target" per line).
    if clock % 0.5 == 0 and bsx.fs.exists("interaction.txt") then
        local ok, text = pcall(bsx.fs.read, "interaction.txt")
        pcall(bsx.fs.delete, "interaction.txt")
        for keyText, targetText in tostring(ok and text or ""):gmatch("(%d+) (%d+)") do
            local key, target = tonumber(keyText), tonumber(targetText)
            if key == TALK_ITEM_KEY then
                if convo then
                    log("Talk item: a conversation is already open")
                elseif nearest and nearest.key == target and nearest.distance <= CLOSE_RANGE then
                    log("conversation opened by the Ctrl-menu Talk item")
                    openConversation(nearest.pack, nearest.name)
                else
                    log("Talk item: target " .. targetText .. " is not a pack NPC nearby")
                end
            end
        end
    end
    -- Test trigger (pack authors and automated tests): creating data/open.txt opens the conversation with the
    -- nearest pack NPC within CLOSE_RANGE. (BSX stops scripts that take over 50 ms in a frame: these file checks run
    -- only once a second.)
    if not convo and clock % 1 == 0 and bsx.fs.exists("open.txt") then
        pcall(bsx.fs.delete, "open.txt")
        if nearest and nearest.distance <= CLOSE_RANGE then
            log("conversation opened by the test trigger (data/open.txt)")
            openConversation(nearest.pack, nearest.name)
        else
            log("data/open.txt ignored: no pack NPC within " .. CLOSE_RANGE .. " m")
        end
    end
    sendGestures()
    -- Parley.asi mirrors bin64\Parley\packs into data\packs and signals changes with data/reload.txt.
    if clock % 1 == 0 and bsx.fs.exists("reload.txt") then
        pcall(bsx.fs.delete, "reload.txt")
        loadPacks()
    end
    -- Test trigger: data/gesture.txt (gesture name, event name or hash) sends the gesture to the nearest pack NPC.
    if clock % 1 == 0 and bsx.fs.exists("gesture.txt") then
        local ok, text = pcall(bsx.fs.read, "gesture.txt")
        pcall(bsx.fs.delete, "gesture.txt")
        local name = ok and type(text) == "string" and text:match("[%w_]+")
        if name and nearest then
            gesture(name)
        else
            log("data/gesture.txt ignored: no event name or no pack NPC nearby")
        end
    end
    readChoice()
    -- A talk key was swallowed by Parley.asi (it does so only while screen.txt says prompt or talk_armed). Not gated
    -- on the prompt being up right now: it can blink off for a moment when the key is pressed, and the request used
    -- to wait until it came back (1 s, long enough for a second press to land inside the window). tryOpen checks
    -- the target and its distance anyway.
    if not convo and bsx.fs.exists("talk_key.txt") then
        pcall(bsx.fs.delete, "talk_key.txt")
        if talkArmed and nearest and nearest.distance <= TALK_RANGE and clock >= blockedUntil then
            -- "Talk" item key (CtrlMenuTalk with Ctrl held, or QuickTalk in the game's quick prompt): the item's own
            -- native action never started; open with the pack NPC in range.
            blockedUntil = clock + 1.5
            log("talk request for " .. nearest.name .. " (Talk item key)")
            openConversation(nearest.pack, nearest.name)
        else
            tryOpen("prompt key")
        end
    end
    -- Parley's own prompt, with the pack NPC targeted and in range.
    local prompt = nil
    if not convo and nearest and nearest.distance <= OPEN_RANGE and focusName == nearest.name
       and clock - focusAt <= 0.5 then
        prompt = promptText(nearest.pack)
    end
    -- "Talk" item keys: armed with a pack NPC within TALK_RANGE. Without Ctrl the game shows its quick prompt
    -- ("[T] Talk") with the NPC near but does not report that focus to BSX, so range alone decides; near her, the key
    -- belongs to Parley.
    local armed = (not convo and nearest and nearest.distance <= TALK_RANGE and nearest.pack.ctrl_menu ~= false)
                  and true or false
    if convo then
        currentPrompt, talkArmed = nil, false   -- the dialogue window replaces everything
    elseif prompt ~= currentPrompt or armed ~= talkArmed then
        currentPrompt, talkArmed = prompt, armed
        writeScreen(false)
    end
    if convo then
        -- The NPC keeps her routine and the actor list sometimes flickers: close only after CLOSE_DELAY seconds in a
        -- row away or missing.
        if not nearest or nearest.name ~= convo.npc or nearest.distance > CLOSE_RANGE then
            convo.awaySince = convo.awaySince or clock
            if clock - convo.awaySince >= CLOSE_DELAY then close("too_far") end
        else
            convo.awaySince = nil
        end
    elseif nearest then
        if nearest.distance <= LOOSE_RANGE and not greeted[nearest.name] then
            if looseLine(nearest.pack, nearest.pack.on_approach) or not nearest.pack.on_approach then
                greeted[nearest.name] = true
            end
        elseif nearest.distance > 30 then
            greeted[nearest.name] = nil
        end
    end
end

bsx.on("battle_state", function(e)
    if inBattle and not e.in_battle and nearest and nearest.distance <= LOOSE_RANGE then
        looseLine(nearest.pack, nearest.pack.after_combat)
    end
    inBattle = e.in_battle
end)

local function reset()
    if convo then close("load") end
    greeted, nearest = {}, nil
end
bsx.on("title_screen", reset)
bsx.on("load_request", reset)
bsx.on("save_load", reset)

loadPacks()
writeScreen(false)
pcall(bsx.fs.delete, "choice.txt")
local asiStatusRead = readAsiStatus()
if not asiStatusRead then log("data/asi_status.txt not found yet (is Parley.asi installed?)") end
-- Inspect mode for pack authors: while data/inspect.txt exists (checked every 2 s), every NPC the player targets (or,
-- without game.world.target, the nearest one within 6 m in front of the player) is written to data/inspected.txt
-- ("character_name<TAB>key", newest last, 40 lines at most) and to the BSX log. That name is what a pack's "npcs"
-- list needs.
local inspectMode, lastInspected, inspected = false, nil, {}
local function inspect()
    local t = gameTarget()
    local a = t and t.actor_key ~= 0 and t.actor
    local name, key = a and a.character_name, a and (a.key or t.actor_key)
    if not name then
        local p = game.player_position()
        local list = p and game.actors.nearby(6, 32) or {}
        local best = nil
        for _, n in ipairs(list) do
            if n.character_name and n.distance and n.distance > 0.5 and inFront(p, n.x, n.z, 35)
               and (not best or n.distance < best.distance) then
                best = n
            end
        end
        if best then name, key = best.character_name, best.key end
    end
    if not name or name == lastInspected then return end
    lastInspected = name
    local line = name .. "\t" .. tostring(key)
    log("inspect: " .. line)
    inspected[#inspected + 1] = line
    if #inspected > 40 then table.remove(inspected, 1) end
    pcall(bsx.fs.write, "inspected.txt", table.concat(inspected, "\n") .. "\n")
end

-- state.json only serves automated tests: written only while data/test_mode.txt exists (checked every 10 s).
local testMode = bsx.fs.exists("test_mode.txt")
bsx.every(250, function()
    update()
    if clock % 10 == 0 then testMode = bsx.fs.exists("test_mode.txt") end
    if clock % 2 == 0 then inspectMode = bsx.fs.exists("inspect.txt") end
    if inspectMode then pcall(inspect) end
    if not asiStatusRead and clock % 5 == 0 then asiStatusRead = readAsiStatus() end
    if testMode and clock % 0.5 == 0 then writeState() end
end)
log("engine " .. VERSION .. " loaded")
