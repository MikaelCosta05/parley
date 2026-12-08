-- Parley engine: the pack check behind each pack's report.txt (docs/PACK_FORMAT.md, "The pack report").
-- Loaded by main.lua, which passes the parsers it shares with the conversation code. Author: Mikael0.
return function(d)
local parseCondition, parseAction, gestureHash, isLangTable, DIALOG_TYPES =
    d.parseCondition, d.parseAction, d.gestureHash, d.isLangTable, d.DIALOG_TYPES

-- ---- checking packs (the pack report) ----------------------------------------------------------------
local function set(list)
    local s = {}
    for _, v in ipairs(list) do s[v] = true end
    return s
end
local PACK_FIELDS = set{"name", "format", "npcs", "display_name", "title", "nodes", "entry", "topics", "priority",
                        "ctrl_menu", "prompt", "exit_text", "stance", "volume", "mouth", "on_approach", "after_combat"}
local NODE_FIELDS = set{"text", "voice", "volume", "mouth", "native_line", "gesture", "do", "variants", "options",
                        "hub"}
local VARIANT_FIELDS = set{"if", "text", "voice", "volume", "mouth", "native_line", "gesture", "do", "options"}
local OPTION_FIELDS = set{"text", "if", "do", "goto", "end", "topics"}
local TOPIC_FIELDS = set{"text", "if", "do", "goto", "end", "npcs"}
local ENTRY_FIELDS = set{"if", "goto"}
local LOOSE_FIELDS = set{"if", "voice", "volume", "mouth", "do"}

local function distance(a, b)
    if #a > 40 or #b > 40 then return 99 end
    local prev = {}
    for j = 0, #b do prev[j] = j end
    for i = 1, #a do
        local cur = {[0] = i}
        for j = 1, #b do
            local cost = a:sub(i, i) == b:sub(j, j) and 0 or 1
            cur[j] = math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
        end
        prev = cur
    end
    return prev[#b]
end

local function checkFields(t, known, where, add)
    local unknown = {}
    for k in pairs(t) do
        if type(k) ~= "string" then
            add("warning", where .. ": unexpected list entry " .. tostring(k))
        elseif not known[k] then
            unknown[#unknown + 1] = k
        end
    end
    table.sort(unknown)
    for _, k in ipairs(unknown) do
        local best, bestD = nil, 3
        for name in pairs(known) do
            local d = distance(k:lower(), name)
            if d < bestD then best, bestD = name, d end
        end
        add("warning", where .. ": unknown field \"" .. k .. "\"" .. (best and (" (did you mean \"" .. best .. "\"?)") or ""))
    end
end

local function checkText(v, where, add, allowList)
    if v == nil or type(v) == "string" or type(v) == "number" then return end
    if allowList and type(v) == "table" and v[1] ~= nil then return end
    if isLangTable(v) then
        for code, s in pairs(v) do
            if not (type(s) == "string" or (allowList and type(s) == "table")) then
                add("warning", where .. ": the \"" .. code .. "\" text is not a string")
            end
        end
        return
    end
    add("warning", where .. ": expected a text or a language table")
end

local function checkConditions(cond, where, add)
    if cond == nil then return end
    local list = type(cond) == "table" and cond or {cond}
    for _, c in ipairs(list) do
        if not parseCondition(c) then add("warning", where .. ": condition \"" .. tostring(c) .. "\" cannot be read") end
    end
end

local function checkActions(actions, where, add)
    if actions == nil then return end
    local list = type(actions) == "table" and actions or {actions}
    for _, raw in ipairs(list) do
        local a = parseAction(raw)
        if not a then
            add("warning", where .. ": action \"" .. tostring(raw) .. "\" cannot be read")
        elseif a.var:sub(1, 1) == "_" or a.var:find(":_", 1, true) then
            add("warning", where .. ": action \"" .. tostring(raw) .. "\" changes a name reserved for Parley")
        end
    end
end

local function checkVoiceFields(t, where, add)
    checkText(t.voice, where .. " voice", add)
    if t.volume ~= nil and not tonumber(t.volume) then add("warning", where .. ": volume is not a number") end
    if t.mouth ~= nil and t.mouth ~= false and t.mouth ~= "auto" then
        local items = type(t.mouth) == "table" and t.mouth or {}
        if type(t.mouth) ~= "table" then for item in tostring(t.mouth):sub(1, 200):gmatch("[^,%s]+") do items[#items + 1] = item end end
        for _, item in ipairs(items) do
            if not (tonumber(item) or DIALOG_TYPES[tostring(item)]) then
                add("warning", where .. ": unknown dialogue type \"" .. tostring(item) .. "\" in mouth")
            end
        end
    end
end

-- Records a goto target: "node", "@hub", "@back" or "pack:node" (checked once every pack is loaded).
local function checkTarget(pack, target, where, add, refs)
    if type(target) ~= "string" or target == "" then add("warning", where .. ": goto is not a node name"); return end
    if target == "@hub" or target == "@back" then return end
    local c = target:find(":", 1, true)
    if c then
        refs[#refs + 1] = {pack = target:sub(1, c - 1), node = target:sub(c + 1), where = where, add = add}
    elseif type(pack.nodes[target]) ~= "table" then
        add("warning", where .. ": goto \"" .. target .. "\" names a node that does not exist")
    else
        refs[#refs + 1] = {pack = pack.name, node = target}
    end
end

local function checkOption(pack, o, where, add, refs, isTopic)
    if type(o) ~= "table" then add("warning", where .. ": not an object"); return end
    if not isTopic and o.topics == true then return end
    checkFields(o, isTopic and TOPIC_FIELDS or OPTION_FIELDS, where, add)
    if o.text == nil then add("warning", where .. ": no text") end
    checkText(o.text, where .. " text", add)
    checkConditions(o["if"], where, add)
    checkActions(o["do"], where, add)
    if o["goto"] ~= nil then
        checkTarget(pack, o["goto"], where, add, refs)
        if o["end"] then add("warning", where .. ": has both goto and end (end wins)") end
    end
    if isTopic and o.npcs ~= nil then
        local own = set(pack.npcs)
        for _, n in ipairs(type(o.npcs) == "table" and o.npcs or {}) do
            if not own[n] then add("warning", where .. ": npcs lists " .. tostring(n) .. ", who is not in the pack's npcs") end
        end
    end
end

local function checkNodeBody(pack, node, where, add, refs, known)
    checkFields(node, known, where, add)
    checkText(node.text, where .. " text", add)
    checkVoiceFields(node, where, add)
    if node.native_line ~= nil and node.native_line ~= false and
       not (tonumber(node.native_line) or DIALOG_TYPES[tostring(node.native_line)]) then
        add("warning", where .. ": unknown dialogue type \"" .. tostring(node.native_line) .. "\" in native_line")
    end
    if node.gesture ~= nil and node.gesture ~= false and not gestureHash(node.gesture) then
        add("warning", where .. ": unknown gesture \"" .. tostring(node.gesture) .. "\"")
    end
    checkActions(node["do"], where, add)
    if node.options ~= nil and type(node.options) ~= "table" then add("warning", where .. ": options is not a list") end
    for i, o in ipairs(type(node.options) == "table" and node.options or {}) do
        checkOption(pack, o, where .. ", option " .. i, add, refs, false)
    end
end

-- Checks one pack. add(level, text) collects the report; refs collects goto targets for the reachability check.
local function checkPack(pack, add, refs)
    checkFields(pack, PACK_FIELDS, "pack", add)
    if #pack.npcs == 0 then add("warning", "pack: npcs is empty: the pack is never used") end
    for i, n in ipairs(pack.npcs) do
        if type(n) ~= "string" or n == "" then add("warning", "pack: npcs entry " .. i .. " is not an NPC name") end
    end
    checkText(pack.display_name, "pack display_name", add)
    checkText(pack.title, "pack title", add, true)
    checkText(pack.exit_text, "pack exit_text", add)
    if pack.prompt ~= false and pack.prompt ~= true then checkText(pack.prompt, "pack prompt", add) end
    if pack.priority ~= nil and not tonumber(pack.priority) then add("warning", "pack: priority is not a number") end
    if pack.stance ~= nil and pack.stance ~= false and not gestureHash(pack.stance) then
        add("warning", "pack: unknown stance \"" .. tostring(pack.stance) .. "\"")
    end
    checkVoiceFields(pack, "pack", add)
    local names = {}
    for name, node in pairs(pack.nodes) do
        if type(node) ~= "table" then
            add("warning", "node " .. tostring(name) .. ": not an object")
        else
            names[#names + 1] = name
        end
    end
    table.sort(names)
    for _, name in ipairs(names) do
        local node = pack.nodes[name]
        local where = "node " .. name
        checkNodeBody(pack, node, where, add, refs, NODE_FIELDS)
        if node.variants ~= nil and type(node.variants) ~= "table" then add("warning", where .. ": variants is not a list") end
        for i, v in ipairs(type(node.variants) == "table" and node.variants or {}) do
            if type(v) ~= "table" then
                add("warning", where .. ", variant " .. i .. ": not an object")
            else
                checkConditions(v["if"], where .. ", variant " .. i, add)
                checkNodeBody(pack, v, where .. ", variant " .. i, add, refs, VARIANT_FIELDS)
            end
        end
    end
    local isMain = type(pack.nodes.start) == "table"
    if pack.entry ~= nil and type(pack.entry) ~= "table" then add("warning", "pack: entry is not a list") end
    for i, rule in ipairs(type(pack.entry) == "table" and pack.entry or {}) do
        local where = "entry rule " .. i
        if type(rule) ~= "table" then
            add("warning", where .. ": not an object")
        else
            checkFields(rule, ENTRY_FIELDS, where, add)
            checkConditions(rule["if"], where, add)
            checkTarget(pack, rule["goto"] or "start", where, add, refs)
            if not isMain and rule["if"] == nil then
                add("warning", where .. ": an add-on's entry rule without \"if\" always opens the conversation")
            end
        end
    end
    if pack.topics ~= nil and type(pack.topics) ~= "table" then add("warning", "pack: topics is not a list") end
    for i, t in ipairs(type(pack.topics) == "table" and pack.topics or {}) do
        checkOption(pack, t, "topic " .. i, add, refs, true)
    end
    for _, field in ipairs({"on_approach", "after_combat"}) do
        local line = pack[field]
        if line ~= nil then
            if type(line) ~= "table" then
                add("warning", "pack: " .. field .. " is not an object")
            else
                checkFields(line, LOOSE_FIELDS, field, add)
                checkConditions(line["if"], field, add)
                checkActions(line["do"], field, add)
                checkVoiceFields(line, field, add)
            end
        end
    end
    if not isMain and #(type(pack.topics) == "table" and pack.topics or {}) == 0 and
       #(type(pack.entry) == "table" and pack.entry or {}) == 0 then
        add("warning", "pack: no start node, no topics and no entry rules: it adds nothing to its NPCs")
    end
end

-- Nodes nothing leads to: from start, entry rules and topics, through options (and their variants), across packs.
local function unreachable(refs, packs)
    local reached, queue = {}, {}
    local function reach(packName, node)
        local c = node:find(":", 1, true)
        if c then packName, node = node:sub(1, c - 1), node:sub(c + 1) end
        local key = packName .. "/" .. node
        if reached[key] or not packs[packName] or type(packs[packName].nodes[node]) ~= "table" then return end
        reached[key] = true
        queue[#queue + 1] = {packs[packName], node}
    end
    for name, pack in pairs(packs) do
        if type(pack.nodes.start) == "table" then reach(name, "start") end
        for _, rule in ipairs(type(pack.entry) == "table" and pack.entry or {}) do
            if type(rule) == "table" and type(rule["goto"] or "start") == "string" then reach(name, rule["goto"] or "start") end
        end
        for _, t in ipairs(type(pack.topics) == "table" and pack.topics or {}) do
            if type(t) == "table" and type(t["goto"]) == "string" then reach(name, t["goto"]) end
        end
    end
    local function follow(pack, opts)
        for _, o in ipairs(type(opts) == "table" and opts or {}) do
            local g = type(o) == "table" and o["goto"]
            if type(g) == "string" then reach(pack.name, g) end
        end
    end
    local i = 1
    while queue[i] do
        local pack, name = queue[i][1], queue[i][2]
        local node = pack.nodes[name]
        follow(pack, node.options)
        for _, v in ipairs(type(node.variants) == "table" and node.variants or {}) do
            if type(v) == "table" then follow(pack, v.options) end
        end
        i = i + 1
    end
    for _, r in ipairs(refs) do
        if r.add then   -- "pack:node" targets
            if not packs[r.pack] then
                r.add("warning", r.where .. ": goto names pack \"" .. r.pack .. "\", which is not installed")
            elseif type(packs[r.pack].nodes[r.node]) ~= "table" then
                r.add("warning", r.where .. ": goto names node \"" .. r.node .. "\" of " .. r.pack .. ", which does not exist")
            end
        end
    end
    return reached
end

return {checkPack = checkPack, unreachable = unreachable}
end
