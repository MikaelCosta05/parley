-- Parley engine: the API for other BSX scripts (docs/PACK_FORMAT.md, "For BSX scripts: events and the API").
-- bsx.bus.call("parley.api.<name>", data) returns a table with ok (and reason when ok is false). Loaded by main.lua,
-- which passes what the calls need; convo(), nearest() and npcs() return the engine's current values. Author: Mikael0.
return function(c)
local CLOSE_RANGE = c.CLOSE_RANGE

local function findNpc(name)
    local nearest, npcs = c.nearest(), c.npcs()
    if not name then
        if nearest and nearest.distance <= CLOSE_RANGE then return nearest end
        return nil, "no NPC with a pack within " .. CLOSE_RANGE .. " m"
    end
    local info = npcs[name]
    if not info then return nil, "no pack lists " .. tostring(name) end
    if nearest and nearest.name == name and nearest.distance <= CLOSE_RANGE then return nearest end
    for _, a in ipairs(game.actors.nearby(CLOSE_RANGE, 64) or {}) do
        if a.character_name == name and (a.distance or 1e9) <= CLOSE_RANGE then
            return {name = name, distance = a.distance, info = info, key = a.key, actor = a.actor, x = a.x, y = a.y, z = a.z}
        end
    end
    return nil, tostring(name) .. " is not within " .. CLOSE_RANGE .. " m"
end

local function varName(var)
    return type(var) == "string" and #var <= 64 and var:match("^[%w_%.]+$") ~= nil
end

local API = {
    status = function()
        local convo = c.convo()
        if not convo then return {ok = true, version = c.VERSION, open = false} end
        return {ok = true, version = c.VERSION, open = true, npc = convo.npc, pack = c.packName(convo.main),
                node = convo.nodeName, node_pack = c.packName(convo.nodePack), page = convo.page or 1,
                pages = convo.pages and #convo.pages or 1}
    end,
    open = function(data)
        if c.convo() then return {ok = false, reason = "a conversation is already open"} end
        local who, why = findNpc(data.npc)
        if not who then return {ok = false, reason = why} end
        local ok, why2 = c.openConversation(who, data.node)
        return ok and {ok = true} or {ok = false, reason = why2}
    end,
    ["goto"] = function(data)
        local convo = c.convo()
        if not convo then return {ok = false, reason = "no conversation is open"} end
        local pack, name = c.resolve(convo.main, data.node)
        if not pack or type(pack.nodes[name]) ~= "table" then
            return {ok = false, reason = "node " .. tostring(data.node) .. " does not exist"}
        end
        c.showNode(pack, name)
        return {ok = true}
    end,
    close = function()
        if not c.convo() then return {ok = false, reason = "no conversation is open"} end
        c.close("api")
        return {ok = true}
    end,
    get = function(data)
        if type(data.pack) ~= "string" or not varName(data.var) then return {ok = false, reason = "pack and var are needed"} end
        return {ok = true, value = c.readVar({name = data.pack}, data.var)}
    end,
    set = function(data)
        if type(data.pack) ~= "string" or not varName(data.var) or data.var:sub(1, 1) == "_" then
            return {ok = false, reason = "pack and var (letters, digits, _ and ., not starting with _) are needed"}
        end
        if type(data.value) ~= "number" and type(data.value) ~= "string" then
            return {ok = false, reason = "value must be a number or a text"}
        end
        return {ok = c.writeVar({name = data.pack}, data.var, data.value) and true or false}
    end,
}

if bsx.bus and bsx.bus.provide then
    for name, fn in pairs(API) do
        local ok, handle, why = pcall(bsx.bus.provide, "parley.api." .. name, function(data)
            local okCall, result = pcall(fn, type(data) == "table" and data or {})
            if okCall then return result end
            c.log("api " .. name .. ": " .. tostring(result))
            return {ok = false, reason = "internal error"}
        end)
        if not ok or not handle then c.log("could not provide parley.api." .. name .. ": " .. tostring(why or handle)) end
    end
end
end
