-- Out-of-game harness for the Parley engine (bsx/parley/main.lua): a fake BSX and game, an in-memory data folder,
-- a bus and a list of nearby NPCs. Lua 5.4 or later. Used by test_engine.lua; not part of the release.
local H = {}

-- ---- BSX's limits on Lua patterns -------------------------------------------------------------------------
-- In BSX a pattern call (find, match, gmatch, gsub) refuses a subject over 4 KiB (find too, even plain), a pattern
-- over 256 bytes, and a pattern with q repeated items when (subject length + 1)^(q+1) > 16,785,409 ("pattern too
-- slow"). The harness applies the same rules to every string call the engine makes.
local plainString = {}
for k, v in pairs(string) do plainString[k] = v end
local function quantifiers(p)
    local q, i, n = 0, 1, #p
    while i <= n do
        local c = plainString.sub(p, i, i)
        if c == "%" then
            i = i + 2
        elseif c == "[" then
            i = i + 1
            if plainString.sub(p, i, i) == "^" then i = i + 1 end
            if plainString.sub(p, i, i) == "]" then i = i + 1 end
            while i <= n and plainString.sub(p, i, i) ~= "]" do
                if plainString.sub(p, i, i) == "%" then i = i + 1 end
                i = i + 1
            end
            i = i + 1
        else
            if c == "*" or c == "+" or c == "-" or c == "?" then q = q + 1 end
            i = i + 1
        end
    end
    return q
end
local function guard(s, p, plain)
    s = tostring(s)
    if #s > 4096 then error("BSX limit: string call on more than 4 KiB", 3) end
    if plain then return end
    p = tostring(p)
    if #p > 256 then error("BSX limit: pattern over 256 bytes", 3) end
    if (#s + 1) ^ (quantifiers(p) + 1) > 16785409 then error("BSX limit: pattern too slow for this subject", 3) end
end
local limited = setmetatable({
    find = function(s, p, init, plain) guard(s, p, plain); return plainString.find(s, p, init, plain) end,
    match = function(s, p, init) guard(s, p); return plainString.match(s, p, init) end,
    gmatch = function(s, p) guard(s, p); return plainString.gmatch(s, p) end,
    gsub = function(s, p, r, n) guard(s, p); return plainString.gsub(s, p, r, n) end,
}, {__index = plainString})
local stringMeta = getmetatable("")
local function limits(on) stringMeta.__index = on and limited or plainString end

-- ---- JSON (decode only, enough for dialogue.json) ----------------------------------------------------
local function decode(text)
    limits(false)   -- BSX's decoder is native code: no Lua pattern limits
    local ok, a, b = pcall(H._decode, text)
    limits(true)
    if not ok then error(a, 0) end
    return a, b
end
H.limits = limits

function H._decode(text)
    local pos = 1
    local function err(msg) error(msg .. " at " .. pos, 0) end
    local function ws() pos = text:find("[^ \t\r\n]", pos) or #text + 1 end
    local value
    local function str()
        pos = pos + 1
        local out = {}
        while true do
            local c = text:sub(pos, pos)
            if c == "" then err("unterminated string") end
            if c == '"' then pos = pos + 1; break end
            if c == "\\" then
                local e = text:sub(pos + 1, pos + 1)
                local map = {['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t"}
                if map[e] then out[#out + 1] = map[e]; pos = pos + 2
                elseif e == "u" then
                    local code = tonumber(text:sub(pos + 2, pos + 5), 16)
                    pos = pos + 6
                    if code >= 0xD800 and code < 0xDC00 and text:sub(pos, pos + 1) == "\\u" then
                        local low = tonumber(text:sub(pos + 2, pos + 5), 16)
                        code = 0x10000 + (code - 0xD800) * 0x400 + (low - 0xDC00)
                        pos = pos + 6
                    end
                    out[#out + 1] = utf8.char(code)
                else err("bad escape") end
            else
                out[#out + 1] = c
                pos = pos + 1
            end
        end
        return table.concat(out)
    end
    value = function()
        ws()
        local c = text:sub(pos, pos)
        if c == "{" then
            pos = pos + 1
            local t = {}
            ws()
            if text:sub(pos, pos) == "}" then pos = pos + 1; return t end
            while true do
                ws()
                if text:sub(pos, pos) ~= '"' then err("expected key") end
                local k = str()
                ws()
                if text:sub(pos, pos) ~= ":" then err("expected :") end
                pos = pos + 1
                t[k] = value()
                ws()
                local d = text:sub(pos, pos)
                pos = pos + 1
                if d == "}" then return t end
                if d ~= "," then err("expected , or }") end
            end
        elseif c == "[" then
            pos = pos + 1
            local t = {}
            ws()
            if text:sub(pos, pos) == "]" then pos = pos + 1; return t end
            while true do
                t[#t + 1] = value()
                ws()
                local d = text:sub(pos, pos)
                pos = pos + 1
                if d == "]" then return t end
                if d ~= "," then err("expected , or ]") end
            end
        elseif c == '"' then
            return str()
        elseif text:sub(pos, pos + 3) == "true" then pos = pos + 4; return true
        elseif text:sub(pos, pos + 4) == "false" then pos = pos + 5; return false
        elseif text:sub(pos, pos + 3) == "null" then pos = pos + 4; return nil
        else
            local num = text:match("^-?%d+%.?%d*[eE]?[-+]?%d*", pos)
            if not num or num == "" then err("unexpected character") end
            pos = pos + #num
            return tonumber(num)
        end
    end
    local ok, result = pcall(function()
        local v = value()
        ws()
        if pos <= #text then err("trailing text") end
        return v
    end)
    if ok then return result end
    return nil, result
end
H.decode = decode

-- ---- the fake world ------------------------------------------------------------------------------------
function H.new(enginePath)
    local w = {files = {}, saves = {}, logs = {}, events = {}, providers = {}, every = {}, on = {}, actors = {},
               failWrites = {}, time = {day = 10, hour = 12, minute = 0}}

    local bsx = {}
    bsx.log = function(msg) w.logs[#w.logs + 1] = msg end
    bsx.fs = {
        read = function(path)
            local s = w.files[path]
            if s == nil then return nil, "not found" end
            return s
        end,
        write = function(path, text)
            if w.failWrites[path] and w.failWrites[path] > 0 then
                w.failWrites[path] = w.failWrites[path] - 1
                return false, "file write failed"
            end
            w.files[path] = text
            return true
        end,
        exists = function(path)
            if w.files[path] ~= nil then return true end
            for k in pairs(w.files) do if k:sub(1, #path + 1) == path .. "/" then return true end end
            return false
        end,
        delete = function(path) w.files[path] = nil; return true end,
        list = function(dir)
            local seen, out = {}, {}
            for k in pairs(w.files) do
                if k:sub(1, #dir + 1) == dir .. "/" then
                    local rest = k:sub(#dir + 2)
                    local slash = rest:find("/", 1, true)
                    local entry = slash and (rest:sub(1, slash)) or rest
                    if not seen[entry] then seen[entry] = true; out[#out + 1] = entry end
                end
            end
            table.sort(out)
            return out
        end,
    }
    bsx.json = {decode = decode}
    bsx.save = {
        get = function(key) return w.saves[key] end,
        set = function(key, value) w.saves[key] = value; return true end,
    }
    bsx.every = function(ms, fn) w.every[#w.every + 1] = {ms = ms, fn = fn} end
    bsx.on = function(name, fn) w.on[name] = w.on[name] or {}; table.insert(w.on[name], fn) end
    bsx.bus = {
        emit = function(topic, data) w.events[#w.events + 1] = {topic = topic, data = data} end,
        provide = function(name, fn)
            if w.providers[name] then return nil, "already provided" end
            w.providers[name] = fn
            return {}
        end,
        call = function(name, data)
            local fn = w.providers[name]
            if not fn then return false, "no provider" end
            return fn(data)
        end,
    }
    bsx.system = {info = function() return {viewport_w = 1600, viewport_h = 900} end}

    local game = {}
    game.time = function() return w.time end
    game.player_state = function() return {world_ready = true} end
    game.in_cutscene = function() return false end
    game.player_position = function() return {x = 0, y = 0, z = 0, yaw_deg = 0} end
    game.world = {target = function() return nil, "not available" end}
    game.ui = {state = function() return {active_control_count = 20} end}
    game.actors = {
        nearby = function(range, max)
            local out = {}
            for _, a in ipairs(w.actors) do if a.distance <= range then out[#out + 1] = a end end
            table.sort(out, function(a, b) return a.distance < b.distance end)
            return out
        end,
        screen_bounds = function() return {cx = 800, y = 300, h = 400, on_screen = true} end,
    }

    local env = {bsx = bsx, game = game, string = limited, table = table, math = math, utf8 = utf8, pairs = pairs,
                 ipairs = ipairs, next = next, tostring = tostring, tonumber = tonumber, type = type, pcall = pcall,
                 select = select, error = error, setmetatable = setmetatable, getmetatable = getmetatable,
                 rawget = rawget, rawset = rawset, assert = assert}
    w.env = env
    -- require("lib.name") loads lib/name.lua next to main.lua, once, in the same sandbox (as BSX does).
    local folder = enginePath:match("^(.*)[/\\]") or "."
    local modules = {}
    env.require = function(name)
        if modules[name] ~= nil then return modules[name] end
        local path = folder .. "/" .. name:gsub("%.", "/") .. ".lua"
        local f = io.open(path, "rb")
        assert(f, "module not found: " .. path)
        local size = #f:read("a")
        f:close()
        assert(size <= 65536, "BSX limit: " .. path .. " is over 64 KiB")
        local chunk, why = loadfile(path, "t", env)
        assert(chunk, why)
        local result = chunk()
        modules[name] = result == nil and true or result
        return modules[name]
    end

    -- Puts an NPC near the player (distance in m).
    function w.place(name, distance, key)
        w.actors = {{character_name = name, distance = distance, key = key or 777, x = 0, y = 0, z = -distance,
                     yaw_deg = 0, actor = 0x1234567}}
    end
    -- Adds a pack folder as Parley.asi would mirror it.
    function w.pack(name, json, voices)
        w.files["packs/" .. name .. "/dialogue.json"] = json
        w.files["packs/" .. name .. "/mirror.txt"] = "mirror\n"
        if voices then w.files["packs/" .. name .. "/voices.txt"] = voices end
    end
    function w.load()
        local f = io.open(enginePath, "rb")
        local size = #f:read("a")
        f:close()
        assert(size <= 65536, "BSX limit: main.lua is over 64 KiB (" .. size .. " bytes)")
        local chunk, why = loadfile(enginePath, "t", env)
        assert(chunk, why)
        limits(true)
        chunk()
    end
    -- One engine tick of 250 ms (and the 100 ms timer).
    function w.tick(n)
        for _ = 1, n or 1 do
            for _, e in ipairs(w.every) do e.fn() end
        end
    end
    function w.reload()
        w.files["reload.txt"] = "1"
        w.tick(4)
    end
    -- The current screen.txt as a table: id, open, name, text, title, options{}.
    function w.screen()
        local s = {options = {}}
        for line in (w.files["screen.txt"] or ""):gmatch("[^\n]+") do
            local k, v = line:match("^([%w_]+)=(.*)$")
            if k == "option" then s.options[#s.options + 1] = v elseif k then s[k] = v end
        end
        return s
    end
    function w.choose(n)
        w.files["choice.txt"] = "id=" .. w.screen().id .. "\noption=" .. n .. "\n"
        w.tick(1)
    end
    function w.open()
        w.files["open.txt"] = ""
        w.tick(4)
    end
    function w.report(name) return w.files["packs/" .. name .. "/report.txt"] or "" end
    function w.call(name, data) return bsx.bus.call(name, data) end
    function w.eventsOf(topic)
        local out = {}
        for _, e in ipairs(w.events) do if e.topic == topic then out[#out + 1] = e.data end end
        return out
    end
    return w
end

return H
