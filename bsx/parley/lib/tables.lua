-- Parley engine: data tables (dialogue types, AI events, gestures, Parley's own texts). Loaded by main.lua.
-- Author: Mikael0.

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

-- Parley's own texts in the game's languages, used when no pack sets "exit_text" or "prompt".
local DEFAULT_GOODBYE = {
    en = "Goodbye.", ["pt-BR"] = "Até logo.", ["pt-PT"] = "Adeus.", es = "Adiós.", ["es-419"] = "Adiós.",
    fr = "Au revoir.", de = "Auf Wiedersehen.", it = "Arrivederci.", pl = "Do widzenia.", ru = "До свидания.",
    tr = "Hoşça kal.", ja = "さようなら。", ko = "안녕히 계세요.", ["zh-CN"] = "再见。", ["zh-TW"] = "再見。",
    ar = "وداعًا."}
local DEFAULT_TALK = {
    en = "Talk", ["pt-BR"] = "Conversar", ["pt-PT"] = "Conversar", es = "Hablar", ["es-419"] = "Hablar",
    fr = "Parler", de = "Sprechen", it = "Parla", pl = "Rozmawiaj", ru = "Поговорить", tr = "Konuş", ja = "話す",
    ko = "대화하기", ["zh-CN"] = "交谈", ["zh-TW"] = "交談", ar = "تحدث"}
-- The single option on every page of a node but the last ("text" as a list; the pack's continue_text replaces it).
local DEFAULT_CONTINUE = {
    en = "(Continue)", ["pt-BR"] = "(Continuar)", ["pt-PT"] = "(Continuar)", es = "(Continuar)",
    ["es-419"] = "(Continuar)", fr = "(Continuer)", de = "(Weiter)", it = "(Continua)", pl = "(Dalej)",
    ru = "(Далее)", tr = "(Devam)", ja = "（続ける）", ko = "(계속)", ["zh-CN"] = "（继续）", ["zh-TW"] = "（繼續）",
    ar = "(متابعة)"}

return {DIALOG_TYPES = DIALOG_TYPES, AI_EVENTS = AI_EVENTS, GESTURES = GESTURES,
        DEFAULT_GOODBYE = DEFAULT_GOODBYE, DEFAULT_TALK = DEFAULT_TALK, DEFAULT_CONTINUE = DEFAULT_CONTINUE}
