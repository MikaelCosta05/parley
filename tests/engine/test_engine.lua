-- Tests of the Parley engine outside the game. From the repository root: lua tests/engine/test_engine.lua
-- (Lua 5.4 or later). Exit code 0 when every check passes.
package.path = "tests/engine/?.lua;" .. package.path
local H = require("harness")
local ENGINE = "bsx/parley/main.lua"

local passed, failed, current = 0, 0, ""
local function check(cond, what, extra)
    if cond then
        passed = passed + 1
    else
        failed = failed + 1
        print("FAIL [" .. current .. "] " .. what .. (extra and ("\n     " .. tostring(extra)) or ""))
    end
end
local function scenario(name, fn)
    current = name
    local ok, why = pcall(fn)
    if not ok then failed = failed + 1; print("ERROR [" .. name .. "] " .. tostring(why)) end
end
local function readFile(path)
    local f = assert(io.open(path, "rb"))
    local s = f:read("a")
    f:close()
    return s
end
local function join(list) return table.concat(list, " | ") end
local function world(status)
    local w = H.new(ENGINE)
    w.files["asi_status.txt"] = status or "version=0.7.0\ngame_build=1.0.0.3850\nnative=1\nprompt_key=F\n"
    return w
end

-- ---------------------------------------------------------------------------------------------------------------
scenario("the example packs load without warnings", function()
    local w = world()
    w.pack("example_monk", readFile("packs/example_monk/dialogue.json"))
    local f = io.open("packs/elowen/dialogue.json", "rb")
    if f then w.pack("elowen", f:read("a")); f:close() end
    w.load()
    local r = w.report("example_monk")
    check(r:find("0 error(s), 0 warning(s)", 1, true), "example_monk report has no problems", r)
    if f then check(w.report("elowen"):find("0 error(s)", 1, true), "elowen loads", w.report("elowen")) end
end)

scenario("a plain conversation still works (start, goto, end, path rule)", function()
    local w = world()
    w.pack("mira", [[{"format":1,"display_name":"Mira","title":"Hernand|Mill","npcs":["NPC_Mira"],
      "nodes":{"start":{"text":"Hello.","do":"visits+=1","options":[
        {"text":"Mill?","goto":"mill"},{"text":"Bye.","end":true}]},
       "mill":{"text":"Slow.","voice":"voice/mill.wav","options":[{"text":"Back.","goto":"start"}]}}}]])
    w.load()
    w.place("NPC_Mira", 2)
    w.open()
    local s = w.screen()
    check(s.open == "1" and s.name == "Mira" and s.text == "Hello.", "first screen", join({s.open, s.name, s.text}))
    check(s.title == "Hernand|Mill", "title", s.title)
    check(join(s.options) == "Mill? | Bye.", "options", join(s.options))
    check(w.saves["parley.mira.visits"] == 1, "do ran once", w.saves["parley.mira.visits"])
    w.choose(1)
    check(w.screen().text == "Slow.", "goto mill")
    check((w.files["voice.txt"] or ""):find("mira/voice/mill.wav", 1, true), "voice requested", w.files["voice.txt"])
    w.choose(1)
    check(w.screen().text == "Hello.", "back to start")
    check(w.saves["parley.mira.visits"] == 1, "going back does not run do again", w.saves["parley.mira.visits"])
    w.choose(2)
    check(w.screen().open == "0", "end closes")
    check(w.saves["parley.mira._talks"] == 1, "_talks counted")
    local ends = w.eventsOf("parley.end")
    check(#ends == 1 and ends[1].reason == "end" and ends[1].pack == "mira", "parley.end event")
end)

scenario("topics from add-on packs, priority order and @hub", function()
    local w = world()
    w.pack("main", [[{"npcs":["NPC_A"],"display_name":"Ana","nodes":{
      "start":{"text":"Hi.","options":[{"text":"Own.","goto":"own"},{"text":"Bye.","end":true}]},
      "own":{"text":"Mine.","options":[{"text":"Ok.","goto":"@hub"}]}}}]])
    w.pack("addon_low", [[{"npcs":["NPC_A"],"topics":[{"text":"Low topic","goto":"t"}],
      "nodes":{"t":{"text":"Low here.","do":"heard=1","options":[{"text":"Back","goto":"@hub"}]}}}]])
    w.pack("addon_high", [[{"npcs":["NPC_A"],"priority":5,"topics":[{"text":"High topic","goto":"h"},
      {"text":"Hidden","if":"never","goto":"h"}],"nodes":{"h":{"text":"High here.","options":[{"text":"Back","goto":"@back"}]}}}]])
    w.load()
    w.place("NPC_A", 2)
    w.open()
    check(join(w.screen().options) == "Own. | High topic | Low topic | Bye.", "topics before the ending option",
          join(w.screen().options))
    w.choose(3)
    check(w.screen().text == "Low here.", "topic goes to the add-on's node", w.screen().text)
    check(w.saves["parley.addon_low.heard"] == 1, "add-on's do uses its own variables")
    local choices = w.eventsOf("parley.choice")
    check(choices[#choices].pack == "main" and choices[#choices].main_pack == "main", "choice event in the hub")
    w.choose(1)
    check(w.screen().text == "Hi.", "@hub returns to the main menu", w.screen().text)
    w.choose(2)
    check(w.screen().text == "High here.", "high topic", w.screen().text)
    w.choose(1)
    check(w.screen().text == "Hi.", "@back returns to the previous node", w.screen().text)
    w.choose(1)
    check(w.screen().text == "Mine.", "own option still works")
    w.choose(1)
    check(w.screen().text == "Hi.", "@hub from the main pack's node")
    check(w.report("main"):find("this pack owns the conversation", 1, true), "report: owner", w.report("main"))
    check(w.report("addon_low"):find("conversation owned by main", 1, true), "report: add-on", w.report("addon_low"))
end)

scenario("the topics marker and hub nodes", function()
    local w = world()
    w.pack("main", [[{"npcs":["NPC_B"],"nodes":{
      "start":{"text":"Intro.","options":[{"text":"Menu","goto":"menu"}]},
      "menu":{"hub":true,"text":"What?","options":[{"text":"First"},{"topics":true},{"text":"Last","end":true}]}}}]])
    w.pack("addon", [[{"npcs":["NPC_B"],"topics":[{"text":"T"}],"nodes":{}}]])
    w.load()
    w.place("NPC_B", 2)
    w.open()
    check(join(w.screen().options) == "Menu", "no topics outside the hub", join(w.screen().options))
    w.choose(1)
    check(join(w.screen().options) == "First | T | Last", "topics at the marker", join(w.screen().options))
end)

scenario("an NPC with only add-on packs gets a plain hub", function()
    local w = world()
    w.pack("a1", [[{"npcs":["NPC_C"],"display_name":"Guard","exit_text":"Leave.","topics":[{"text":"Ask","goto":"q"}],
      "nodes":{"q":{"text":"Move along.","options":[{"text":"Fine","goto":"@hub"}]}}}]])
    w.load()
    w.place("NPC_C", 3)
    w.open()
    local s = w.screen()
    check(s.open == "1" and s.name == "Guard" and s.text == "", "plain hub", join({s.open, s.name, s.text}))
    check(join(s.options) == "Ask | Leave.", "topics plus exit", join(s.options))
    w.choose(1)
    w.choose(1)
    check(w.screen().text == "", "back to the plain hub")
    w.choose(2)
    check(w.screen().open == "0", "exit closes")
    check(w.eventsOf("parley.end")[1].pack == nil, "no main pack in the event")
end)

scenario("entry rules of an add-on and the API", function()
    local w = world()
    w.pack("main", [[{"npcs":["NPC_D"],"nodes":{"start":{"text":"Usual.","options":[{"text":"Bye","end":true}]}}}]])
    w.pack("quest", [[{"npcs":["NPC_D"],"priority":1,"entry":[{"if":"stage=2","goto":"greet"}],
      "nodes":{"greet":{"text":"About the caravan...","options":[{"text":"Go on","goto":"@hub"}]}}}]])
    w.load()
    w.place("NPC_D", 2)
    w.open()
    check(w.screen().text == "Usual.", "without the quest stage the main start opens")
    w.choose(1)
    local r = w.call("parley.api.set", {pack = "quest", var = "stage", value = 2})
    check(r and r.ok, "api set")
    check(w.call("parley.api.get", {pack = "quest", var = "stage"}).value == 2, "api get")
    check(not w.call("parley.api.set", {pack = "quest", var = "_talks", value = 1}).ok, "reserved names refused")
    w.open()
    check(w.screen().text == "About the caravan...", "the add-on's entry rule wins", w.screen().text)
    w.choose(1)
    check(w.screen().text == "Usual.", "@hub from an add-on's first node goes to the main hub", w.screen().text)
    local st = w.call("parley.api.status", {})
    check(st.ok and st.open and st.node == "start" and st.pack == "main", "api status")
    check(w.call("parley.api.goto", {node = "quest:greet"}).ok and w.screen().text == "About the caravan...", "api goto")
    check(w.call("parley.api.close", {}).ok and w.screen().open == "0", "api close")
    check(w.eventsOf("parley.end")[2].reason == "api", "close reason api")
    local o = w.call("parley.api.open", {npc = "NPC_D", node = "start"})
    check(o.ok and w.screen().text == "Usual.", "api open with a node", o.reason)
    check(not w.call("parley.api.open", {}).ok, "api open refuses a second conversation")
    check(#w.eventsOf("parley.started") >= 3 and #w.eventsOf("parley.node") >= 5, "started and node events")
    w.call("parley.api.close", {})
    check(not w.call("parley.api.open", {npc = "NPC_Z"}).ok, "api open: unknown NPC")
end)

scenario("two main packs: the higher priority wins", function()
    local w = world()
    w.pack("b_pack", [[{"npcs":["NPC_E"],"nodes":{"start":{"text":"From B."}}}]])
    w.pack("a_pack", [[{"npcs":["NPC_E"],"nodes":{"start":{"text":"From A."}}}]])
    w.pack("c_pack", [[{"npcs":["NPC_E"],"priority":2,"nodes":{"start":{"text":"From C."}}}]])
    w.load()
    w.place("NPC_E", 2)
    w.open()
    check(w.screen().text == "From C.", "priority 2 owns her", w.screen().text)
    check(join(w.screen().options) == "Goodbye.", "exit option when a node has none")
end)

scenario("languages", function()
    local w = world("version=0.7.0\nnative=1\nlanguage=pt-BR\nvoice_language=en\n")
    w.pack("l", [[{"npcs":["NPC_F"],"display_name":{"en":"Smith","pt-BR":"Ferreiro"},
      "title":{"en":["Hernand"],"pt":["Hernanda"]},
      "nodes":{"start":{"text":{"en":"Hello.","pt-BR":"Olá."},"voice":{"en":"v/en.wav","pt-BR":"v/pt.wav"},
        "options":[{"text":{"en":"Bye","es":"Adiós"},"end":true},{"text":{"es":"Uno","fr":"Un"},"end":true}]}}}]])
    w.load()
    w.place("NPC_F", 2)
    w.open()
    local s = w.screen()
    check(s.name == "Ferreiro" and s.text == "Olá.", "pt-BR text", join({s.name, s.text}))
    check(s.title == "Hernanda", "base language match (pt for pt-BR)", s.title)
    check(join(s.options) == "Bye | Uno", "fallback to en, then the first code", join(s.options))
    check((w.files["voice.txt"] or ""):find("l/v/en.wav", 1, true), "voice follows the voice language", w.files["voice.txt"])
end)

scenario("the pack report finds mistakes", function()
    local w = world()
    w.pack("bad", [[{"npcs":["NPC_G"],"displayname":"X","nodes":{
      "start":{"text":"Hi","optoins":[],"gesture":"wavee","native_line":"Helo","options":[
        {"text":"a","goto":"nowhere"},{"text":"b","if":"a=<3","goto":"start","end":true},{"text":"c","do":"x++"},
        {"text":"d","goto":"other:node"}]},
      "lonely":{"text":"Nobody comes here."}}}]], "missing voice/a.wav\nbad voice/b.wav: not PCM\n")
    w.load()
    local r = w.report("bad")
    for _, want in ipairs({'unknown field "displayname" (did you mean "display_name"?)',
                           'unknown field "optoins" (did you mean "options"?)', 'unknown gesture "wavee"',
                           'unknown dialogue type "Helo"', 'goto "nowhere" names a node that does not exist',
                           'condition "a=<3" cannot be read', "has both goto and end", 'action "x++" cannot be read',
                           'goto names pack "other", which is not installed',
                           "node lonely: no option, entry rule or topic leads to it",
                           "voice file missing voice/a.wav", "voice file bad voice/b.wav: not PCM"}) do
        check(r:find(want, 1, true), "report mentions: " .. want, r)
    end
    w.pack("broken", "{not json")
    w.pack("nolist", [[{"npcs":{"a":1},"nodes":{}}]])
    w.reload()
    check(w.report("broken"):find("invalid JSON", 1, true) and w.report("broken"):find("NOT loaded", 1, true),
          "invalid JSON is an error", w.report("broken"))
    check(w.report("nolist"):find("ERROR", 1, true), "npcs must be a list", w.report("nolist"))
end)

scenario("a failed screen.txt write is retried", function()
    local w = world()
    w.pack("m", [[{"npcs":["NPC_H"],"nodes":{"start":{"text":"Hi."}}}]])
    w.load()
    w.place("NPC_H", 2)
    w.failWrites["screen.txt"] = 1
    w.files["open.txt"] = ""
    w.tick(4)
    check(w.screen().open == "1", "screen written after the retry", w.files["screen.txt"])
    local retried = false
    for _, l in ipairs(w.logs) do if l:find("written on a retry", 1, true) then retried = true end end
    check(retried, "retry logged")
end)

scenario("Talk item keys are armed if any pack gives the item", function()
    local w = world()
    w.pack("m", [[{"npcs":["NPC_I"],"ctrl_menu":false,"nodes":{"start":{"text":"Hi."}}}]])
    w.pack("a", [[{"npcs":["NPC_I"],"topics":[{"text":"x"}],"nodes":{}}]])
    w.load()
    w.place("NPC_I", 3)
    w.tick(2)
    check(w.screen().talk_armed == "1", "armed through the add-on", w.files["screen.txt"])
end)

scenario("pack authors' keys: open the nearest pack NPC, name the aimed NPC", function()
    local w = world("version=0.7.0\nnative=1\ndebug_open_vk=120\ndebug_inspect_vk=121\n")
    w.pack("m", [[{"npcs":["NPC_J"],"nodes":{"start":{"text":"Hi."}}}]])
    w.load()
    w.place("NPC_J", 3)
    w.tick(2)
    local function press(vk) for _, fn in ipairs(w.on["key"] or {}) do fn({down = true, virtual_key = vk}) end end
    press(121)
    check((w.files["notice.txt"] or ""):find("copy=NPC_J", 1, true), "inspect key copies the aimed NPC's name",
          w.files["notice.txt"])
    check((w.files["notice.txt"] or ""):find("packs: m", 1, true), "and lists its packs", w.files["notice.txt"])
    press(120)
    w.tick(1)
    check(w.screen().open == "1" and w.screen().text == "Hi.", "open key opens the conversation", w.files["screen.txt"])
    press(120)
    check((w.files["notice.txt"] or ""):find("already open", 1, true), "second press: already open")
end)

scenario("Parley's own texts follow the game's language", function()
    local w = world("version=0.7.0\nnative=1\nlanguage=pt-BR\n")
    w.pack("m", [[{"npcs":["NPC_K"],"ctrl_menu":false,"nodes":{"start":{"text":"Oi."}}}]])
    w.load()
    w.place("NPC_K", 3)
    w.tick(3)
    check(w.screen().prompt == "F|Conversar", "default prompt in pt-BR", w.files["screen.txt"])
    -- harness box: y 300, h 400 on a 900-pixel screen; chest = 1.4 m of 1.8 m from the feet
    local x, y = (w.files["prompt_pos.txt"] or ""):match("^([%d%.]+),([%d%.]+)")
    check(tonumber(y) and math.abs(tonumber(y) - (300 + 400 * 0.4 / 1.8) / 900) < 0.002, "prompt pinned at chest height",
          w.files["prompt_pos.txt"])
    w.open()
    check(join(w.screen().options) == "Até logo.", "default exit option in pt-BR", join(w.screen().options))
end)

scenario("long inputs never trip BSX's pattern limits", function()
    local w = world()
    local long = string.rep("a", 300) .. "=1"
    local voices = {}
    for i = 1, 150 do voices[#voices + 1] = "missing voice/line_number_" .. i .. "_with_a_long_name.wav" end
    w.pack("big", [[{"npcs":["NPC_L"],"nodes":{"start":{"text":"Hi.","options":[
      {"text":"Long","if":"]] .. long .. [["},{"text":"Bye","end":true}]}}}]], table.concat(voices, "\n") .. "\n")
    w.load()
    check(#table.concat(voices, "\n") > 4096, "voices.txt is over 4 KiB")
    H.limits(false)   -- the test's own searches in a report over 4 KiB
    local r = w.report("big")
    local all, cond = r:find("voice file missing voice/line_number_150", 1, true), r:find("cannot be read", 1, true)
    H.limits(true)
    check(all, "every voice line read")
    check(cond, "the long condition is reported")
    w.place("NPC_L", 2)
    w.open()
    check(join(w.screen().options) == "Bye", "the long condition hides its option, the engine runs on",
          join(w.screen().options))
end)

scenario("pages: text as a list, a voice and a gesture per page, options on the last page", function()
    local w = world()
    w.pack("story", [[{"npcs":["NPC_S"],"display_name":"Sara","nodes":{
      "start":{"text":"Hi.","options":[{"text":"Tell me.","goto":"tale"},{"text":"Bye.","end":true}]},
      "tale":{"text":["One.","Two.","Three."],"voice":["voice/1.wav","","voice/3.wav"],"gesture":["wave","","point"],
        "do":"told+=1","options":[{"text":"Again.","goto":"start"},{"text":"Wow.","end":true}]}}}]])
    w.load()
    check(w.report("story"):find("0 error(s), 0 warning(s)", 1, true), "pages pass the check", w.report("story"))
    w.place("NPC_S", 2)
    w.open()
    w.choose(1)
    local s = w.screen()
    check(s.text == "One." and join(s.options) == "(Continue)" and s.page == "1/3", "page 1 with the continue option",
          join({s.text, join(s.options), tostring(s.page)}))
    check((w.files["voice.txt"] or ""):find("story/voice/1.wav", 1, true), "voice of page 1", w.files["voice.txt"])
    check(w.saves["parley.story.told"] == 1, "do runs once, on the first page")
    w.files["voice.txt"] = nil
    local id1 = s.id
    w.choose(1)
    s = w.screen()
    check(s.text == "Two." and join(s.options) == "(Continue)" and s.page == "2/3" and s.id ~= id1, "page 2",
          join({s.text, join(s.options), tostring(s.page)}))
    check(w.files["voice.txt"] == nil, "an empty voice entry plays nothing")
    w.choose(1)
    s = w.screen()
    check(s.text == "Three." and join(s.options) == "Again. | Wow." and s.page == "3/3", "last page shows the options",
          join({s.text, join(s.options), tostring(s.page)}))
    check((w.files["voice.txt"] or ""):find("story/voice/3.wav", 1, true), "voice of page 3", w.files["voice.txt"])
    check(w.saves["parley.story.told"] == 1, "the do did not run again on later pages")
    local pagesEv = w.eventsOf("parley.page")
    check(#pagesEv == 2 and pagesEv[2].page == 3 and pagesEv[2].pages == 3 and pagesEv[2].node == "tale",
          "parley.page events", #pagesEv)
    check(#w.eventsOf("parley.choice") == 1, "the continue option is not a parley.choice")
    local st = w.call("parley.api.status", {})
    check(st.page == 3 and st.pages == 3, "API status gives the page", tostring(st.page) .. "/" .. tostring(st.pages))
    w.choose(1)   -- Again. -> start (going back on the path)
    check(w.screen().text == "Hi.", "back to start")
end)

scenario("pages: going back to a node with pages shows its last page; Esc on any page leaves", function()
    local w = world()
    w.pack("p", [[{"npcs":["NPC_P"],"continue_text":{"en":"More...","pt-BR":"Mais..."},"nodes":{
      "start":{"text":["A1","A2"],"options":[{"text":"Go","goto":"b"}]},
      "b":{"text":"B","options":[{"text":"Back","goto":"@back"}]}}}]])
    w.load()
    w.place("NPC_P", 2)
    w.open()
    check(w.screen().text == "A1" and join(w.screen().options) == "More...", "continue_text replaces the option",
          join(w.screen().options))
    w.choose(1)
    w.choose(1)
    check(w.screen().text == "B", "on b")
    w.choose(1)
    local s = w.screen()
    check(s.text == "A2" and join(s.options) == "Go" and s.page == "2/2", "@back shows the last page with options",
          join({s.text, join(s.options), tostring(s.page)}))
    w.choose(1)
    check(w.screen().text == "B", "on b again")
    w.files["choice.txt"] = "id=" .. w.screen().id .. "\noption=0\n"
    w.tick(1)
    check(w.screen().open == "0", "Esc leaves from a node")
    w.open()
    w.files["choice.txt"] = "id=" .. w.screen().id .. "\noption=0\n"
    w.tick(1)
    check(w.screen().open == "0", "Esc leaves from a first page")
end)

scenario("pages: languages, single values and the pack report", function()
    local w = world("version=0.7.0\ngame_build=1.0.0.3850\nnative=1\nprompt_key=F\nlanguage=pt-BR\nvoice_language=en\n")
    w.pack("lang", [[{"npcs":["NPC_L"],"nodes":{
      "start":{"text":{"en":["E1","E2"],"pt-BR":["P1","P2","P3"]},"voice":{"en":["v/e1.wav","v/e2.wav"]},
        "gesture":"wave","options":[{"text":"Ok","goto":"mixed"}]},
      "mixed":{"text":[{"en":"M1","pt-BR":"Um"},"Dois"],"voice":"v/m.wav","options":[{"text":"Bye","end":true}]}}}]])
    local long = string.rep("palavra ", 50)
    w.pack("warn", [[{"npcs":["NPC_W"],"nodes":{"start":{"text":["a","b"],"voice":["1.wav","2.wav","3.wav"],
      "gesture":["wave","wavee"],"options":[{"text":"x","goto":"long"}]},
      "long":{"text":"]] .. long .. [[","options":[{"text":"y","end":true}]},
      "empty":{"text":[]}}}]])
    w.load()
    check(w.report("lang"):find("0 error(s), 0 warning(s)", 1, true), "language tables of pages pass", w.report("lang"))
    w.place("NPC_L", 2)
    w.open()
    check(w.screen().text == "P1" and join(w.screen().options) == "(Continuar)" and w.screen().page == "1/3",
          "pt-BR pages and continue text", join({w.screen().text, join(w.screen().options), tostring(w.screen().page)}))
    check((w.files["voice.txt"] or ""):find("lang/v/e1.wav", 1, true), "voice list of the voice language", w.files["voice.txt"])
    w.choose(1); w.choose(1)
    check(w.screen().text == "P3" and join(w.screen().options) == "Ok", "third pt-BR page has the options")
    w.files["voice.txt"] = nil
    w.choose(1)
    check(w.screen().text == "Um" and w.screen().page == "1/2", "list of language tables", w.screen().text)
    check((w.files["voice.txt"] or ""):find("lang/v/m.wav", 1, true), "a single voice plays on the first page")
    w.files["voice.txt"] = nil
    w.choose(1)
    check(w.screen().text == "Dois" and w.files["voice.txt"] == nil, "a single voice does not repeat on page 2")
    local r = w.report("warn")
    for _, want in ipairs({"voice has 3 entries but the text has 2 page(s)", 'unknown gesture "wavee"',
                           "node long text is long (400 characters)", "node empty text: the list of pages is empty"}) do
        check(r:find(want, 1, true), "report: " .. want, r)
    end
end)

print(string.format("%d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
