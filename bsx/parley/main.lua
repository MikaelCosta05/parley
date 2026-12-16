-- Parley - NPC Dialogue Framework for Crimson Desert: the dialogue engine (BSX script, safe mode).
-- Author: Mikael0. Version 0.7.0.
--
-- Packs: data/packs/<pack>/dialogue.json, a compact copy that Parley.asi mirrors from bin64\Parley\packs\<pack>\
-- (the voice files stay there and Parley.asi plays them). Pack format: docs/PACK_FORMAT.md.
--
-- Parley.asi and the engine talk through small files in data/ (a BSX script can only read and write its own data/
-- folder): the list is in docs/PROTOCOL.md. BSX counts every file in data/ against a 4 MiB quota (one oversized log
-- once shut the script down), so only small command files are written here; the log goes to bsx.log.
--
-- BSX bus: events "parley.started", "parley.node", "parley.page", "parley.choice" and "parley.end"; API
-- "parley.api.*" (docs/PACK_FORMAT.md, "For BSX scripts: events and the API").

local VERSION = "0.7.0"
local OPEN_RANGE = 4           -- m: Parley's own prompt (and its key) works within this range
local TALK_RANGE = 5           -- m: the "Talk" item keys are armed within this range (the game's quick prompt
                               --    appears a little farther away than OPEN_RANGE)
local CLOSE_RANGE = 10         -- m: farther than this for CLOSE_DELAY seconds in a row, the conversation closes
local CLOSE_DELAY = 2
local LOOSE_RANGE = 8          -- m: loose lines (on_approach, after_combat)
local LOOSE_INTERVAL = 20      -- s between loose lines
local TALK_ITEM_KEY = 1950001  -- interaction key of the "Talk" item added by the "Parley - Base" data mod
local NPC_HEIGHT = 1.8         -- m: the height BSX gives the NPC's screen box (game.actors.screen_bounds)
local PROMPT_HEIGHT = 1.4      -- m above the feet: where Parley's prompt is pinned (chest)
local HEAD_HEIGHT = 1.67       -- m above the feet: where Parley.asi looks for the NPC's sound object (mouth)

local clock = 0                -- seconds since the script started (0.25 per tick)
local packs = {}               -- pack name (its folder) -> pack
local npcs = {}                -- character name -> {npc, list (her packs, by priority), main, armed, display}
local convo = nil              -- the open conversation (see openConversation)
local nextId = 1000            -- screen ids; a stale choice.txt is deleted at load
local lastLooseLine = -1e9
local greeted = {}             -- character name -> true (on_approach already tried during this approach)
local inBattle = false
local nearest = nil            -- nearest NPC with packs: {name, distance, info, key, x, y, z, yaw, actor}
local nativeOk = nil           -- from asi_status.txt; false = Parley.asi turned its game-dependent features off
local promptKey = "F"          -- key shown in Parley's prompt (asi_status.txt "prompt_key", else the default)
local textLang, voiceLang = "en", "en"   -- from asi_status.txt "language" and "voice_language"
local debugOpenVk, debugInspectVk = 0, 0  -- pack authors' keys (Parley.ini [Debug] OpenKey, InspectKey); 0 = off

local function log(text) bsx.log("parley: " .. text) end

-- Big data tables (dialogue types, AI events, gestures, Parley's own texts): lib/tables.lua. BSX reads at most
-- 64 KiB per file, so the engine is split into modules.
local TABLES = require("lib.tables")

local function emit(topic, data)
    if bsx.bus and bsx.bus.emit then pcall(bsx.bus.emit, topic, data) end
end

-- ---- languages ------------------------------------------------------------------------------------
-- A text may be a language table, {"en": "...", "pt-BR": "..."}. A list (title, mouth) is not one.
local function isLangTable(v)
    if type(v) ~= "table" or v[1] ~= nil or next(v) == nil then return false end
    for k in pairs(v) do if type(k) ~= "string" then return false end end
    return true
end

local function baseOf(code) return (code:match("^%a+") or code):lower() end

-- The value for a language: the same code (case ignored), then the same base language ("pt" and "pt-BR"), then
-- "en", then the first code in alphabetical order. Anything that is not a language table is returned as it is.
local function pick(v, lang)
    if not isLangTable(v) then return v end
    local keys = {}
    for k in pairs(v) do keys[#keys + 1] = k end
    table.sort(keys)
    local want = (lang or "en"):lower()
    for _, k in ipairs(keys) do if k:lower() == want then return v[k] end end
    local base = baseOf(want)
    for _, k in ipairs(keys) do if baseOf(k) == base then return v[k] end end
    for _, k in ipairs(keys) do if k:lower() == "en" then return v[k] end end
    return v[keys[1]]
end

local function tr(v) return pick(v, textLang) end

-- ---- per-save variables (one namespace per pack) ------------------------------------------------
local function saveKey(pack, var)
    if var:find(":", 1, true) then return "parley." .. var:gsub(":", ".") end   -- "other_pack:var"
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
-- with this pack's NPCs ended; 99999 if there was none) and _talks (conversations with this pack's NPCs ended in
-- this save).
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
    return ok
end

-- Conditions: "var" (not 0), "!var", "var=value", "var!=value", "var>=n", "var<=n", "var>n", "var<n".
-- Returns {var, negate} or {var, op, value}, or nil if the condition cannot be read.
local COMPARISONS = {["="] = true, ["=="] = true, ["!="] = true, [">="] = true, ["<="] = true, [">"] = true,
                     ["<"] = true}
-- Read with plain searches: BSX refuses a pattern with several repeated items on a long subject ("pattern too slow"),
-- and a refused pattern would stop the engine in the middle of a conversation.
local function isVarName(v) return #v > 0 and #v <= 128 and v:match("^[%w_:%.]+$") ~= nil end
local function parseCondition(cond)
    cond = tostring(cond)
    if #cond > 256 then return nil end
    cond = cond:gsub("%s", "")
    if cond:sub(1, 1) == "!" and cond:sub(2, 2) ~= "=" then
        local var = cond:sub(2)
        return isVarName(var) and {var = var, negate = true} or nil
    end
    local at = cond:find("[!<>=]")
    if not at then return isVarName(cond) and {var = cond, negate = false} or nil end
    local stop = at
    while stop < #cond and ("!<>="):find(cond:sub(stop + 1, stop + 1), 1, true) do stop = stop + 1 end
    local a, op, b = cond:sub(1, at - 1), cond:sub(at, stop), cond:sub(stop + 1)
    if not isVarName(a) or b == "" or not COMPARISONS[op] then return nil end
    return {var = a, op = op, value = b}
end

-- A list of conditions requires all of them.
local function test(pack, cond)
    if cond == nil then return true end
    if type(cond) == "table" then
        for _, c in ipairs(cond) do if not test(pack, c) then return false end end
        return true
    end
    local c = parseCondition(cond)
    if not c then log("invalid condition in " .. pack.name .. ": " .. tostring(cond)); return false end
    local v = readVar(pack, c.var)
    if not c.op then
        local truthy = v ~= 0 and v ~= "" and v ~= "0"
        if c.negate then return not truthy end
        return truthy
    end
    local op, b = c.op, c.value
    local nv, nb = tonumber(v), tonumber(b)
    if op == "=" or op == "==" then return tostring(v) == b or (nv and nb and nv == nb) or false end
    if op == "!=" then return not (tostring(v) == b or (nv and nb and nv == nb)) end
    if not (nv and nb) then return false end
    if op == ">=" then return nv >= nb end
    if op == "<=" then return nv <= nb end
    if op == ">" then return nv > nb end
    return nv < nb
end

-- Actions: "var=value", "var+=n", "var-=n". Returns {var, op, value}, or nil if the action cannot be read.
local function parseAction(raw)
    local action = tostring(raw)
    if #action > 256 then return nil end
    action = action:gsub("%s", "")
    local eq = action:find("=", 1, true)
    if not eq or eq == #action then return nil end
    local op, var = "=", action:sub(1, eq - 1)
    local last = var:sub(-1)
    if last == "+" or last == "-" then op, var = last .. "=", var:sub(1, -2) end
    if not isVarName(var) then return nil end
    return {var = var, op = op, value = action:sub(eq + 1)}
end

-- The lines of a text, without patterns over the whole text (BSX refuses pattern calls on more than 4 KiB).
local function eachLine(text)
    local out, pos, n = {}, 1, #text
    while pos <= n do
        local window = text:sub(pos, pos + 3999)
        local nl = window:find("\n", 1, true)
        local line = nl and window:sub(1, nl - 1) or window
        pos = pos + (nl or #window)
        if line:sub(-1) == "\r" then line = line:sub(1, -2) end
        if line ~= "" then out[#out + 1] = line end
    end
    return out
end

local function run(pack, actions)
    if actions == nil then return end
    if type(actions) ~= "table" then actions = {actions} end
    for _, raw in ipairs(actions) do
        local a = parseAction(raw)
        if not a then
            log("invalid action in " .. pack.name .. ": " .. tostring(raw))
        elseif a.op == "=" then
            writeVar(pack, a.var, tonumber(a.value) or a.value)
        else
            local current = tonumber(readVar(pack, a.var)) or 0
            local n = tonumber(a.value) or 0
            writeVar(pack, a.var, a.op == "+=" and current + n or current - n)
        end
    end
end

-- ---- native lines ----------------------------------------------------------------------------------
-- A node with "native_line": "<type>" makes the NPC say one of the game's recorded lines of that dialogue type
-- (aidialogtypeinfo), with the game's own voice, subtitle and lip sync; the game picks the line recorded for her voice
-- (aidialogstringinfo). Parley.asi reads data/speak.txt ("actor_hex type param") and queues the request on the NPC's
-- AI component. If her voice has no line of that type, she stays silent.
local DIALOG_TYPES = TABLES.DIALOG_TYPES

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
local AI_EVENTS = TABLES.AI_EVENTS
local GESTURES = TABLES.GESTURES

local function gestureHash(event)
    local name = tostring(event)
    name = GESTURES[name] or name
    return type(event) == "number" and event or tonumber(name) or AI_EVENTS[name] or AI_EVENTS["On" .. name]
end

-- One event at a time: Parley.asi deletes data/ai_event.txt when it reads it; the next one goes out only after that
-- and at least 1 s later.
local gestureQueue, nextGestureAt = {}, 0
local function gesture(event, actor)
    actor = actor or (convo and convo.actor) or (nearest and nearest.actor)
    if event == nil or event == false or event == "" or not hex(actor) or nativeOk == false then return false end
    local h = gestureHash(event)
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
-- "volume" (default 1) on the node or the pack. "voice" may be a language table (picked by the voice language), and
-- on a node with pages a list, one voice per page (see pageItem).
local function mouthTypes(pack, node)
    if node.mouth == false or pack.mouth == false then return "-" end
    local m = node.mouth or pack.mouth or "auto"
    if m == "auto" then return "auto" end
    local items = {}
    if type(m) == "table" then
        items = m
    else
        for item in tostring(m):sub(1, 200):gmatch("[^,%s]+") do items[#items + 1] = item end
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

-- Pages: a node's "text" may be a list, shown one page at a time (see showNode). "voice" and "gesture" may then be
-- lists too, one entry per page; a single voice or gesture belongs to the first page. A language table may hold a
-- list, and a list may hold language tables. Returns the entry of page i (1 when nil) of a value already picked
-- for the language.
local function pageItem(v, i)
    i = i or 1
    if type(v) == "table" and not isLangTable(v) then return v[i] end
    if i == 1 then return v end
    return nil
end

local function playVoice(pack, node, actor, page)
    if type(node) ~= "table" then return false end
    local voice = pick(pageItem(pick(node.voice, voiceLang), page), voiceLang)
    if type(voice) ~= "string" or voice == "" then return false end
    actor = actor or (convo and convo.actor)
    local pos = ""
    if nearest and nearest.x then
        pos = string.format(" %.2f %.2f %.2f", nearest.x, nearest.y + HEAD_HEIGHT, nearest.z)
    end
    local ok, res = pcall(bsx.fs.write, "voice.txt", (hex(actor) or "0") .. " " .. mouthTypes(pack, node) .. " " ..
                          string.format("%.2f", tonumber(node.volume or pack.volume) or 1) .. pos .. "\n" ..
                          pack.name .. "/" .. voice .. "\n")
    return ok and res ~= false
end

-- ---- packs -----------------------------------------------------------------------------------------
-- A pack with a "start" node can own an NPC's conversation (her main pack: the highest priority, then the folder
-- name that sorts first); every pack that lists the NPC adds its topics and entry rules (docs/PACK_FORMAT.md,
-- "Several packs on one NPC").
local function packOrder(a, b)
    local pa, pb = tonumber(a.priority) or 0, tonumber(b.priority) or 0
    if pa ~= pb then return pa > pb end
    return a.name < b.name
end

local function buildIndex()
    npcs = {}
    local names = {}
    for name in pairs(packs) do names[#names + 1] = name end
    table.sort(names)
    for _, name in ipairs(names) do
        local pack = packs[name]
        local seen = {}
        for _, npc in ipairs(pack.npcs) do
            if type(npc) == "string" and npc ~= "" and not seen[npc] then
                seen[npc] = true
                local info = npcs[npc]
                if not info then info = {npc = npc, list = {}}; npcs[npc] = info end
                info.list[#info.list + 1] = pack
            end
        end
    end
    for _, info in pairs(npcs) do
        table.sort(info.list, packOrder)
        for _, pack in ipairs(info.list) do
            if not info.main and type(pack.nodes.start) == "table" then info.main = pack end
            if pack.ctrl_menu ~= false then info.armed = true end
        end
        local first = info.main
        if not (first and first.display_name) then
            first = nil
            for _, pack in ipairs(info.list) do if pack.display_name then first = pack; break end end
        end
        info.displayPack = first or info.main or info.list[1]
    end
end

-- A pack field of the NPC: from her main pack, else from the first of her packs that has it.
local function npcField(info, field)
    if info.main and info.main[field] ~= nil then return info.main[field] end
    for _, pack in ipairs(info.list) do if pack[field] ~= nil then return pack[field] end end
    return nil
end

local function npcName(info)
    local p = info.displayPack
    local name = p and tr(p.display_name)
    if type(name) == "string" then return name end
    return info.main and info.main.name or ""
end

-- ---- checking packs (the pack report): lib/check.lua ------------------------------------------------
local CHECK = require("lib.check")({parseCondition = parseCondition, parseAction = parseAction,
                                    gestureHash = gestureHash, isLangTable = isLangTable,
                                    DIALOG_TYPES = DIALOG_TYPES})
local checkPack, unreachable = CHECK.checkPack, CHECK.unreachable


local function writeReport(name, lines)
    local text = table.concat(lines, "\n") .. "\n"
    if bsx.fs.exists("packs/" .. name .. "/mirror.txt") then pcall(bsx.fs.write, "packs/" .. name .. "/report.txt", text) end
end

local function loadPacks()
    packs = {}
    local ok, entries = pcall(bsx.fs.list, "packs")
    if not ok or type(entries) ~= "table" then log("no packs in data/packs"); buildIndex(); return end
    local found, problems, refs = {}, {}, {}
    for _, entry in ipairs(entries) do
        -- bsx.fs.list returns folders with a trailing "/" (e.g. "my_pack/"); loose files are skipped.
        local name = entry:match("^(.-)/$")
        if name then found[#found + 1] = name end
    end
    table.sort(found)
    for _, name in ipairs(found) do
        local list = {}
        problems[name] = list
        local function add(level, text) list[#list + 1] = {level, text} end
        local okRead, text, why = pcall(bsx.fs.read, "packs/" .. name .. "/dialogue.json")
        if not (okRead and text) then
            add("error", "dialogue.json could not be read (" .. tostring(why or text) ..
                         "); the compacted file must be at most 64 KiB")
        else
            local data, err = bsx.json.decode(text)
            if type(data) ~= "table" then
                add("error", "invalid JSON: " .. tostring(err))
            elseif type(data.nodes) ~= "table" or type(data.npcs) ~= "table" or
                   (next(data.npcs) ~= nil and data.npcs[1] == nil) then
                add("error", "missing \"npcs\" (a list of NPC names) or \"nodes\" (an object)")
            else
                if data.format ~= nil and data.format ~= 1 then
                    add("warning", "pack: unknown format " .. tostring(data.format) .. " (expected 1)")
                end
                if data.name ~= nil then add("warning", "pack: unknown field \"name\" (the folder name is the pack's name)") end
                data.name = name
                packs[name] = data
                local okCheck, why2 = pcall(checkPack, data, add, refs)
                if not okCheck then add("warning", "the check stopped early: " .. tostring(why2)) end
            end
        end
    end
    buildIndex()
    local okReach, reached = pcall(unreachable, refs, packs)
    for _, name in ipairs(found) do
        local list, pack = problems[name], packs[name]
        if pack and okReach then
            local names = {}
            for node, body in pairs(pack.nodes) do if type(body) == "table" and not reached[name .. "/" .. node] then names[#names + 1] = node end end
            table.sort(names)
            for _, node in ipairs(names) do
                list[#list + 1] = {"warning", "node " .. node .. ": no option, entry rule or topic leads to it"}
            end
        end
        -- Voice files Parley.asi could not use (it checks them when it copies the pack).
        if bsx.fs.exists("packs/" .. name .. "/voices.txt") then
            local okV, text = pcall(bsx.fs.read, "packs/" .. name .. "/voices.txt")
            for _, line in ipairs(eachLine(tostring(okV and text or ""))) do
                list[#list + 1] = {"warning", "voice file " .. line}
            end
        end
        local errors, warnings = 0, 0
        for _, p in ipairs(list) do if p[1] == "error" then errors = errors + 1 else warnings = warnings + 1 end end
        local lines = {"Parley pack report: " .. name .. " (engine " .. VERSION .. ")",
                       string.format("%d error(s), %d warning(s)%s", errors, warnings,
                                     errors > 0 and ": the pack is NOT loaded" or ""), ""}
        for _, p in ipairs(list) do
            lines[#lines + 1] = (p[1] == "error" and "ERROR   " or "WARNING ") .. p[2]
            log("pack " .. name .. ": " .. p[1] .. ": " .. p[2])
        end
        if pack then
            local nodeCount, npcLines = 0, {}
            for _, body in pairs(pack.nodes) do if type(body) == "table" then nodeCount = nodeCount + 1 end end
            for _, npc in ipairs(pack.npcs) do
                local info = type(npc) == "string" and npcs[npc]
                if info then
                    local others = {}
                    for _, p in ipairs(info.list) do if p ~= pack then others[#others + 1] = p.name end end
                    npcLines[#npcLines + 1] = "  " .. npc .. ": " ..
                        (info.main == pack and "this pack owns the conversation" or
                         info.main and ("conversation owned by " .. info.main.name .. "; this pack adds to it") or
                         "no pack owns the conversation: a plain hub with the topics") ..
                        (#others > 0 and (" (other packs: " .. table.concat(others, ", ") .. ")") or "")
                end
            end
            if #list > 0 then lines[#lines + 1] = "" end
            lines[#lines + 1] = string.format("Nodes: %d. Topics: %d. Priority: %s.", nodeCount,
                #(type(pack.topics) == "table" and pack.topics or {}), tostring(tonumber(pack.priority) or 0))
            lines[#lines + 1] = "NPCs:"
            for _, l in ipairs(npcLines) do lines[#lines + 1] = l end
            log(string.format("pack %s loaded (%d NPCs, %d warnings)", name, #pack.npcs, warnings))
        end
        writeReport(name, lines)
    end
    for npc, info in pairs(npcs) do
        if #info.list > 1 then
            local names = {}
            for _, p in ipairs(info.list) do names[#names + 1] = p.name end
            log("NPC " .. npc .. ": packs " .. table.concat(names, ", ") .. "; main: " .. (info.main and info.main.name or "none"))
        end
    end
end

-- Parley.asi writes data/asi_status.txt when the game starts: "version=", "game_build=", "native=1/0" and, optionally,
-- "prompt_key=" (the PromptTalk key from Parley.ini), "language=" and "voice_language=" (the game's text and voice
-- languages, or the ones set in Parley.ini). With native=0 the ASI does not run native lines, AI events or mouth
-- carriers, so the engine stops sending them; the window, Parley's prompt and voice files still work.
local function readAsiStatus()
    if not bsx.fs.exists("asi_status.txt") then return false end
    local ok, text = pcall(bsx.fs.read, "asi_status.txt")
    if not ok or type(text) ~= "string" then return false end
    local status = {}
    -- Plain find, no pattern: BSX safe mode rejects patterns with several repeated items ("pattern too slow").
    for _, line in ipairs(eachLine(text)) do
        local eq = line:find("=", 1, true)
        if eq then status[line:sub(1, eq - 1)] = line:sub(eq + 1) end
    end
    nativeOk = status.native ~= "0"
    local key = status.prompt_key and status.prompt_key:match("^%w$")
    if key then promptKey = key:upper() end
    if status.language and status.language ~= "" then textLang = status.language end
    if status.voice_language and status.voice_language ~= "" then voiceLang = status.voice_language end
    debugOpenVk = tonumber(status.debug_open_vk) or 0
    debugInspectVk = tonumber(status.debug_inspect_vk) or 0
    log(string.format("Parley.asi %s, game build %s, native features %s, language %s, voice language %s",
                      tostring(status.version), tostring(status.game_build), nativeOk and "on" or "OFF", textLang,
                      voiceLang))
    if status.version and status.version ~= VERSION then
        log("warning: Parley.asi " .. status.version .. " and engine " .. VERSION .. " are different versions")
    end
    if not nativeOk then
        log("Parley.asi turned off native lines, gestures and mouth movement (see Parley.log)")
    end
    return true
end

-- ---- screen (Parley.asi) -----------------------------------------------------------------------------
local function clean(s)
    s = tostring(s or "")
    if #s > 4000 then s = s:sub(1, 4000) end   -- a longer text would make BSX refuse the gsub
    return (s:gsub("[\r\n]", " "))
end

local DEFAULT_CONTINUE = TABLES.DEFAULT_CONTINUE   -- the option on a page before the last (Parley's own text)
local currentPrompt = nil   -- "Key|Action" of Parley's own prompt while the window is closed, or nil
local talkArmed = false     -- an NPC with the "Talk" item is in range: the ASI swallows the item's keys
local screenRetry = nil     -- the last screen.txt write failed: the "open" to write again on the next update
local function writeScreen(open)
    local lines
    if open and convo then
        local info = convo.info
        lines = {"id=" .. convo.id, "open=1", "name=" .. clean(npcName(info)), "text=" .. clean(convo.text)}
        local t = tr(npcField(info, "title"))
        if type(t) == "table" then t = table.concat(t, "|") end
        if t and t ~= "" then lines[#lines + 1] = "title=" .. clean(t) end
        local page, pages = convo.page or 1, convo.pages and #convo.pages or 1
        if page < pages then
            -- a page before the last: one option that shows the next page (page= is for Parley.asi, which may
            -- ignore it)
            lines[#lines + 1] = "option=" .. clean(tr(npcField(info, "continue_text") or DEFAULT_CONTINUE))
        else
            for _, o in ipairs(convo.options) do lines[#lines + 1] = "option=" .. clean(tr(o.opt.text)) end
        end
        if pages > 1 then lines[#lines + 1] = "page=" .. page .. "/" .. pages end
        lines[#lines + 1] = "talk_armed=0"
    else
        lines = {"id=" .. nextId, "open=0"}
        if currentPrompt then
            lines[#lines + 1] = "prompt=" .. clean(currentPrompt)
            if nearest then
                local name = npcName(nearest.info)
                lines[#lines + 1] = "prompt_name=" .. clean(name ~= "" and name or nearest.name)
            end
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

-- ---- conversation ------------------------------------------------------------------------------------
local DEFAULT_GOODBYE, DEFAULT_TALK = TABLES.DEFAULT_GOODBYE, TABLES.DEFAULT_TALK   -- Parley's own texts

-- An NPC with only add-on packs gets a plain hub: no line, the topics and the exit option.
local function plainHub(info)
    local exit = {text = npcField(info, "exit_text") or DEFAULT_GOODBYE, ["end"] = true}
    return {name = "@hub", virtual = true, nodes = {["@hub"] = {text = "", options = {{topics = true}, exit}}}, npcs = {}}
end

local function packName(pack) return pack and not pack.virtual and pack.name or nil end

local function close(reason)
    if not convo then return end
    log("conversation closed (" .. reason .. ")")
    -- automatic variables: _talks and the time of the last conversation (for _hours_since), for each of her packs
    local now = gameHours()
    for _, pack in ipairs(convo.info.list) do
        writeVar(pack, "_talks", (tonumber(readSaved(pack, "_talks")) or 0) + 1)
        if now then writeVar(pack, "_last_talk", now) end
    end
    emit("parley.end", {pack = packName(convo.info.main), npc = convo.npc, reason = reason})
    if convo.stance then gesture("stop", convo.actor) end
    convo = nil
    writeScreen(false)
end

-- Variants ("variants": list of {if, text, voice, gesture, ...}): picks one at random among those whose "if" passes,
-- not the one picked last time for this node (when there is another). The variant's fields override the node's;
-- with no valid variant, the node is used as it is.
local lastVariant = {}   -- ["pack/node"] = index of the variant picked last
local function pickVariant(pack, key, node)
    if type(node.variants) ~= "table" or #node.variants == 0 then return node end
    local valid = {}
    for i, v in ipairs(node.variants) do
        if type(v) == "table" and test(pack, v["if"]) then valid[#valid + 1] = i end
    end
    if #valid == 0 then return node end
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

-- Topics of all the NPC's packs, by pack priority and name, then their order in "topics".
local function topicsFor(info, npc)
    local out = {}
    for _, pack in ipairs(info.list) do
        for _, t in ipairs(type(pack.topics) == "table" and pack.topics or {}) do
            local ok = type(t) == "table"
            if ok and type(t.npcs) == "table" then
                ok = false
                for _, n in ipairs(t.npcs) do if n == npc then ok = true; break end end
            end
            if ok then out[#out + 1] = {pack = pack, opt = t} end
        end
    end
    return out
end

-- Is this node a hub (where the topics appear)? The main pack's nodes marked "hub", or, if it marks none, the node
-- its own entry rules or "start" open with; the plain hub of an NPC without a main pack.
local function isHub(pack, name)
    if pack.virtual then return true end
    if pack ~= convo.main then return false end
    if convo.mainHasHubs then return pack.nodes[name].hub == true end
    return name == convo.defaultHub
end

-- The options shown for a node: its own (with their "if"), plus the topics in a hub, plus the exit option when none
-- is left. Each entry keeps the pack its "if", "do" and "goto" belong to.
local function buildOptions(pack, node, hub)
    local list = {}
    local function add(p, o)
        if type(o) == "table" and o.topics ~= true and test(p, o["if"]) then list[#list + 1] = {pack = p, opt = o} end
    end
    local opts = type(node.options) == "table" and node.options or {}
    if not hub then
        for _, o in ipairs(opts) do add(pack, o) end
    else
        local topics = topicsFor(convo.info, convo.npc)
        local at = nil
        for i, o in ipairs(opts) do if type(o) == "table" and o.topics == true then at = i; break end end
        if not at then
            for i, o in ipairs(opts) do
                if type(o) == "table" and (o["end"] or not o["goto"]) then at = i; break end
            end
        end
        for i, o in ipairs(opts) do
            if i == at then for _, t in ipairs(topics) do add(t.pack, t.opt) end end
            add(pack, o)
        end
        if not at then for _, t in ipairs(topics) do add(t.pack, t.opt) end end
    end
    if #list == 0 then
        list[1] = {pack = pack, opt = {text = npcField(convo.info, "exit_text") or DEFAULT_GOODBYE, ["end"] = true}}
    end
    return list
end

local showNode   -- defined below (goTo and showNode call each other)

-- A goto target from the pack ctx: "node", "@hub", "@back" or "pack:node". Returns pack, node name (or nil, why).
local function resolve(ctx, target)
    if type(target) ~= "string" or target == "" then return nil, "goto is not a node name" end
    if target == "@back" then
        local prev = convo.path[#convo.path - 1]
        if prev then return prev.pack, prev.name end
        target = "@hub"
    end
    if target == "@hub" then
        if convo.lastHub then return convo.lastHub.pack, convo.lastHub.name end
        if convo.main.virtual then return convo.main, "@hub" end
        if convo.mainHasHubs then
            local names = {}
            for name, node in pairs(convo.main.nodes) do if type(node) == "table" and node.hub == true then names[#names + 1] = name end end
            table.sort(names)
            return convo.main, names[1]
        end
        return convo.main, convo.defaultHub
    end
    local c = target:find(":", 1, true)
    if c then
        local p = packs[target:sub(1, c - 1)]
        if not p then return nil, "pack " .. target:sub(1, c - 1) .. " is not installed" end
        return p, target:sub(c + 1)
    end
    return ctx, target
end

local function goTo(ctx, target)
    local pack, name = resolve(ctx, target)
    if not pack then log("goto \"" .. tostring(target) .. "\": " .. tostring(name)); close("error"); return end
    showNode(pack, name)
end

-- The pages of a node: its "text" as a list of texts in the current language (one page when it is not a list).
local function pagesOf(node)
    local t = tr(node.text)
    if type(t) ~= "table" then return {t} end
    local pages = {}
    for _, p in ipairs(t) do pages[#pages + 1] = tr(p) end
    if #pages == 0 then pages[1] = "" end
    return pages
end

-- Speaks page i of the node being shown: its voice (or, on the first page only, the native line) and its gesture.
local function speakPage(pack, node, i)
    if playVoice(pack, node, nil, i) then
        -- own voice, with the mouth moved by muted native carriers; native_line is skipped
    elseif i == 1 and speakNative(node.native_line) then
        convo.text = nil   -- the game shows its own subtitle for the native line: no second one from Parley
    end
    gesture(pageItem(node.gesture, i))
end

showNode = function(pack, name)
    local base = pack.nodes[name]
    if type(base) ~= "table" then
        log("node \"" .. tostring(name) .. "\" does not exist in " .. pack.name)
        close("error")
        return
    end
    -- The conversation path (as in Skyrim): going to a new node always speaks it (a freshly picked variant and its
    -- "do" actions); going back to a node already on the path (the previous one or any above it) only shows the same
    -- text again, without voice, gesture or actions. A node with pages starts at its first page; going back to it
    -- shows its last page, the one with the options.
    local key = pack.name .. "/" .. name
    local back = nil
    for i, step in ipairs(convo.path) do
        if step.key == key then back = i; break end
    end
    local node
    if back then
        for i = #convo.path, back + 1, -1 do convo.path[i] = nil end
        node = convo.shown[key] or base
    else
        node = pickVariant(pack, key, base)
        convo.shown[key] = node
        run(pack, node["do"])
    end
    local hub = isHub(pack, name)
    if hub then convo.lastHub = {pack = pack, name = name} end
    local options = buildOptions(pack, node, hub)
    nextId = nextId + 1
    convo.id, convo.node, convo.nodeName, convo.nodePack, convo.options = nextId, node, name, pack, options
    convo.pages = pagesOf(node)
    convo.page = back and #convo.pages or 1
    convo.text = convo.pages[convo.page]
    if not back then
        convo.path[#convo.path + 1] = {pack = pack, name = name, key = key}
        speakPage(pack, node, 1)
    end
    writeScreen(true)
    emit("parley.node", {pack = packName(pack), main_pack = packName(convo.main), npc = convo.npc, node = name})
end

-- The player picked the continue option of a page before the last: the next page, with its voice and gesture.
local function nextPage()
    nextId = nextId + 1
    convo.id, convo.page = nextId, convo.page + 1
    convo.text = convo.pages[convo.page]
    speakPage(convo.nodePack, convo.node, convo.page)
    writeScreen(true)
    emit("parley.page", {pack = packName(convo.nodePack), main_pack = packName(convo.main), npc = convo.npc,
                         node = convo.nodeName, page = convo.page, pages = #convo.pages})
end

-- The packs whose entry rules are tried, in order: by priority, the main pack first among equals, then by name.
local function entryOrder(info)
    local list = {}
    for i, p in ipairs(info.list) do list[i] = p end
    table.sort(list, function(a, b)
        local pa, pb = tonumber(a.priority) or 0, tonumber(b.priority) or 0
        if pa ~= pb then return pa > pb end
        if (a == info.main) ~= (b == info.main) then return a == info.main end
        return a.name < b.name
    end)
    return list
end

-- The first node of a pack by its own entry rules, or nil if none passes.
local function entryOf(pack)
    for _, rule in ipairs(type(pack.entry) == "table" and pack.entry or {}) do
        if type(rule) == "table" and test(pack, rule["if"]) then return rule["goto"] or "start" end
    end
    return nil
end

-- who: {name, info, actor, key}. startTarget (API) replaces the entry rules.
local function openConversation(who, startTarget)
    if convo then return false, "a conversation is already open" end
    local info = who.info
    convo = {npc = who.name, info = info, actor = who.actor, path = {}, shown = {}}
    convo.main = info.main or plainHub(info)
    if not convo.main.virtual then
        for _, node in pairs(convo.main.nodes) do
            if type(node) == "table" and node.hub == true then convo.mainHasHubs = true; break end
        end
        convo.defaultHub = entryOf(convo.main) or "start"
    end
    local pack, name
    if startTarget then
        pack, name = resolve(convo.main, startTarget)
        if not pack or type(pack.nodes[name]) ~= "table" then
            convo = nil
            return false, "node " .. tostring(startTarget) .. " does not exist"
        end
    else
        for _, p in ipairs(entryOrder(info)) do
            local target = entryOf(p)
            if target then pack, name = resolve(p, target); if pack then break end end
        end
        if not pack then
            if convo.main.virtual then pack, name = convo.main, "@hub" else pack, name = convo.main, "start" end
        end
    end
    -- Stance: the NPC stops and keeps "talking" while the conversation is open; "stance": false turns it off.
    local stance = info.main and info.main.stance
    if stance ~= false then convo.stance = gesture(stance or "talk") end
    log("conversation opened with " .. who.name .. " (" .. (packName(info.main) or "add-on packs only") .. ")")
    emit("parley.started", {pack = packName(info.main), npc = who.name, node = name})
    showNode(pack, name)
    return true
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
    if convo.pages and convo.page < #convo.pages then nextPage(); return end
    local entry = convo.options[n]
    if not entry then return end
    local o, pack = entry.opt, entry.pack
    local label = tr(o.text)
    log(string.format("choice: %s / %s -> \"%s\"", tostring(packName(convo.nodePack) or "hub"), tostring(convo.nodeName),
                      tostring(label)))
    run(pack, o["do"])
    emit("parley.choice", {pack = packName(convo.nodePack), main_pack = packName(convo.main), npc = convo.npc,
                           node = convo.nodeName, option = n, text = label, ["goto"] = o["goto"]})
    if o["goto"] and not o["end"] then goTo(pack, o["goto"]) else close("end") end
end

-- ---- world -----------------------------------------------------------------------------------------
local function scan()
    nearest = nil
    local list = game.actors.nearby(LOOSE_RANGE + 30, 64)
    if not list then return end
    for _, a in ipairs(list) do
        local info = a.character_name and npcs[a.character_name]
        if info then
            nearest = {name = a.character_name, distance = a.distance, info = info, key = a.key,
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
    if name and npcs[name] then return name end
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
    openConversation(nearest)
end

-- A message for pack authors, shown on screen by Parley.asi for a few seconds; copy also goes to the clipboard.
local function notice(text, copy)
    pcall(bsx.fs.write, "notice.txt", clean(text) .. "\n" .. (copy and ("copy=" .. clean(copy) .. "\n") or ""))
    log(text)
end

local aimedNpc   -- defined with the inspect mode below

bsx.on("key", function(e)
    if not e.down or e['repeat'] or e.reset or e.gamepad then return end
    -- The prompt key only counts while Parley's prompt is on screen (Parley.asi normally swallows it and writes
    -- talk_key.txt; this covers the case where BSX still sees it). E stays with the game (Greet).
    if currentPrompt and e.virtual_key == string.byte(promptKey) then tryOpen("prompt key") end
    -- Pack authors' keys (off unless set in Parley.ini [Debug]).
    if debugOpenVk > 0 and e.virtual_key == debugOpenVk then
        if convo then
            notice("Parley: a conversation is already open")
        elseif nearest and nearest.distance <= CLOSE_RANGE then
            notice("Parley: talking to " .. nearest.name)
            openConversation(nearest)
        else
            notice("Parley: no NPC with a pack within " .. CLOSE_RANGE .. " m")
        end
    elseif debugInspectVk > 0 and e.virtual_key == debugInspectVk and aimedNpc then
        local name = aimedNpc()
        if not name then
            notice("Parley: aim at an NPC (or face one within 6 m) and press the key again")
        else
            local info = npcs[name]
            local which = "no pack"
            if info then
                local list = {}
                for _, pk in ipairs(info.list) do list[#list + 1] = pk.name end
                which = "packs: " .. table.concat(list, ", ")
            end
            notice("Parley: " .. name .. " (" .. which .. "), name copied", name)
        end
    end
end)

-- Parley's own prompt ("[F] Talk") for NPCs without the "Talk" item. Pack "prompt": false = off; a text = the action
-- ("Talk", or "F|Talk": the key shown is always the one Parley.asi listens to, so the part before "|" is replaced).
-- Default: off when the NPC has the item (one of the NPC's packs has ctrl_menu not false), on otherwise, with "Talk"
-- in the game's language. The main pack's "prompt" counts, else the first of the NPC's packs that has one.
local function promptText(info)
    local p = npcField(info, "prompt")
    if p == false then return nil end
    if p == nil or p == true then
        if p == nil and info.armed then return nil end
        p = DEFAULT_TALK
    end
    p = tostring(tr(p))
    local action = p:match("|(.*)$") or p
    if action == "" then action = tostring(tr(DEFAULT_TALK)) end
    return promptKey .. "|" .. action
end

local function looseLine(info, field)
    local pack = info.main
    local line = pack and pack[field]
    if type(line) ~= "table" or convo or clock - lastLooseLine < LOOSE_INTERVAL then return false end
    if line["if"] and not test(pack, line["if"]) then return false end
    lastLooseLine = clock
    playVoice(pack, line, nearest and nearest.actor)
    run(pack, line["do"])
    return true
end

-- ---- API for other BSX scripts: lib/api.lua ---------------------------------------------------------------
require("lib.api")({VERSION = VERSION, CLOSE_RANGE = CLOSE_RANGE, convo = function() return convo end,
                    nearest = function() return nearest end, npcs = function() return npcs end,
                    openConversation = openConversation, resolve = resolve, showNode = showNode, close = close,
                    readVar = readVar, writeVar = writeVar, packName = packName, log = log})

-- ---- state for automated tests (data/state.json) -----------------------------------------------------
local function num(v) return v and string.format("%.2f", v) or "null" end
local function writeState()
    local p = game.player_position and game.player_position()
    local u = game.ui and game.ui.state and game.ui.state()
    local packCount = 0
    for _ in pairs(packs) do packCount = packCount + 1 end
    pcall(bsx.fs.write, "state.json", string.format(
        '{"version":"%s","clock":%s,"npc":%s,"distance":%s,"npc_pos":[%s,%s,%s],"npc_yaw":%s,"player":[%s,%s,%s],"player_yaw":%s,' ..
        '"focus":%s,"controls":%s,"conversation":%s,"node":%s,"node_pack":%s,"page":%s,"packs":%d,"actor":%s,"language":"%s"}',
        VERSION, num(clock), nearest and ('"' .. nearest.name .. '"') or "null", num(nearest and nearest.distance),
        num(nearest and nearest.x), num(nearest and nearest.y), num(nearest and nearest.z),
        num(nearest and nearest.yaw), num(p and p.x), num(p and p.y), num(p and p.z), num(p and p.yaw_deg),
        targetedPackNpc() and "true" or "false", tostring(u and u.active_control_count or "null"),
        convo and "true" or "false", convo and ('"' .. tostring(convo.nodeName) .. '"') or "null",
        convo and convo.nodePack and ('"' .. tostring(convo.nodePack.name) .. '"') or "null",
        convo and tostring(convo.page or 1) or "null", packCount,
        nearest and hex(nearest.actor) and ('"' .. hex(nearest.actor) .. '"') or "null", textLang))
end

-- ---- prompt position on screen -----------------------------------------------------------------------
-- Parley.asi draws Parley's prompt pinned to the NPC (like the game's own "Interact"). For that, 10 times a second
-- while the prompt exists, the engine writes data/prompt_pos.txt with the NPC's chest on screen (x and y from 0 to 1).
-- The BSX drawing layer (bsx.draw) is not used: it is often turned off.
local lastPos, lastBoundsError = nil, nil
local function updatePromptPos()
    if not currentPrompt or convo or not nearest or not nearest.key then
        if lastPos then lastPos = nil; pcall(bsx.fs.delete, "prompt_pos.txt") end
        return
    end
    if not (game.actors and game.actors.screen_bounds) then return end
    local ok, b, why = pcall(game.actors.screen_bounds, nearest.key, NPC_HEIGHT)
    if not ok or type(b) ~= "table" then
        local reason = tostring(ok and why or b)
        if reason ~= lastBoundsError then
            lastBoundsError = reason
            log("prompt position unavailable (" .. reason .. "); Parley's prompt is drawn at the bottom of the screen")
        end
        return
    end
    -- Game window size from bsx.system.info() (it does not depend on the BSX drawing layer); bsx.ui.mouse() as backup.
    local okInfo, info = pcall(function() return bsx.system and bsx.system.info and bsx.system.info() end)
    local m = (okInfo and type(info) == "table" and info.viewport_w) and info
              or (bsx.ui and bsx.ui.mouse and bsx.ui.mouse())
    local vw, vh = m and m.viewport_w, m and m.viewport_h
    if not ok or type(b) ~= "table" or not vw or vw <= 0 or not vh or vh <= 0 then return end
    -- The box spans NPC_HEIGHT from the feet up; the prompt sits PROMPT_HEIGHT above the feet.
    local top, bottom = b.head_y or b.y, b.feet_y or (b.y + b.h)
    local nx, ny = b.cx / vw, (top + (bottom - top) * (NPC_HEIGHT - PROMPT_HEIGHT) / NPC_HEIGHT) / vh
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
        for _, line in ipairs(eachLine(tostring(ok and text or ""))) do
            local keyText, targetText = line:match("^(%d+) (%d+)")
            local key, target = tonumber(keyText), tonumber(targetText)
            if key == TALK_ITEM_KEY then
                if convo then
                    log("Talk item: a conversation is already open")
                elseif nearest and nearest.key == target and nearest.distance <= CLOSE_RANGE then
                    log("conversation opened by the Ctrl-menu Talk item")
                    openConversation(nearest)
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
            openConversation(nearest)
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
        local name = ok and type(text) == "string" and #text < 200 and text:match("[%w_]+")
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
            openConversation(nearest)
        else
            tryOpen("prompt key")
        end
    end
    -- Parley's own prompt, with the pack NPC targeted and in range.
    local prompt = nil
    if not convo and nearest and nearest.distance <= OPEN_RANGE and focusName == nearest.name
       and clock - focusAt <= 0.5 then
        prompt = promptText(nearest.info)
    end
    -- "Talk" item keys: armed with an NPC that has the item within TALK_RANGE. Without Ctrl the game shows its quick
    -- prompt ("[T] Talk") with the NPC near but does not report that focus to BSX, so range alone decides; near her,
    -- the key belongs to Parley.
    local armed = (not convo and nearest and nearest.distance <= TALK_RANGE and nearest.info.armed) and true or false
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
            local main = nearest.info.main
            if looseLine(nearest.info, "on_approach") or not (main and main.on_approach) then
                greeted[nearest.name] = true
            end
        elseif nearest.distance > 30 then
            greeted[nearest.name] = nil
        end
    end
end

bsx.on("battle_state", function(e)
    if inBattle and not e.in_battle and nearest and nearest.distance <= LOOSE_RANGE then
        looseLine(nearest.info, "after_combat")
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

local asiStatusRead = readAsiStatus()
if not asiStatusRead then log("data/asi_status.txt not found yet (is Parley.asi installed?)") end
loadPacks()
writeScreen(false)
pcall(bsx.fs.delete, "choice.txt")
-- Inspect mode for pack authors: while data/inspect.txt exists (checked every 2 s), every NPC the player targets (or,
-- without game.world.target, the nearest one within 6 m in front of the player) is written to data/inspected.txt
-- ("character_name<TAB>key", newest last, 40 lines at most) and to the BSX log. That name is what a pack's "npcs"
-- list needs.
local inspectMode, lastInspected, inspected = false, nil, {}
-- The NPC the player aims at (game.world.target), or the nearest one within 6 m in front: name, key.
-- People's internal names start with N, two or three capitals and "_" (NHM_, NHW_, NTM_...); a targeted object
-- or animal gives way to the nearest person in front.
local function isPerson(name) return name and name:match("^N%u%u%u?_") ~= nil end
local function personInFront()
    local p = game.player_position()
    local list = p and game.actors.nearby(6, 32) or {}
    local best, any, close = nil, nil, nil   -- a person in front; anyone in front; a person within 3 m, any side
    for _, n in ipairs(list) do
        if n.character_name and n.distance and n.distance > 0.5 then
            if inFront(p, n.x, n.z, 35) then
                if not any or n.distance < any.distance then any = n end
                if isPerson(n.character_name) and (not best or n.distance < best.distance) then best = n end
            elseif n.distance <= 3 and isPerson(n.character_name) and (not close or n.distance < close.distance) then
                close = n
            end
        end
    end
    best = best or close or any
    if best then return best.character_name, best.key end
end
aimedNpc = function()
    local t = gameTarget()
    local a = t and t.actor_key ~= 0 and t.actor
    local name, key = a and a.character_name, a and (a.key or t.actor_key)
    if not isPerson(name) then
        local person, personKey = personInFront()
        if isPerson(person) or not name then name, key = person, personKey end
    end
    return name, key
end
local function inspect()
    local name, key = aimedNpc()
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
