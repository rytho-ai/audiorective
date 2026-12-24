-- Loads the VST3 in REAPER, writes the tune as MIDI, sweeps the cutoff with an envelope, saves, renders offline, then records realtime playback.
local dir = os.getenv("PROBE_OUT"); local log = io.open(dir .. "/reaper.log", "w")
local function say(...) local t = {...} for i = 1, #t do t[i] = tostring(t[i]) end log:write(table.concat(t, " ") .. "\n") log:flush() end
reaper.GetSetProjectInfo(0, "PROJECT_SRATE", 48000, true) reaper.GetSetProjectInfo(0, "PROJECT_SRATE_USE", 1, true)
say("reaper", reaper.GetAppVersion())
reaper.InsertTrackAtIndex(0, false) local tr = reaper.GetTrack(0, 0)
local fx = reaper.TrackFX_AddByName(tr, "VST3i:Audiorective Probe Synth", false, -1) if fx < 0 then fx = reaper.TrackFX_AddByName(tr, "Audiorective Probe Synth", false, -1) end
local _, name = reaper.TrackFX_GetFXName(tr, fx) say("fx", fx, name, "params", reaper.TrackFX_GetNumParams(tr, fx))
if fx < 0 then log:close() reaper.Main_OnCommand(40004, 0) return end
for i = 0, 9 do local _, n = reaper.TrackFX_GetParamName(tr, fx, i) local _, v = reaper.TrackFX_GetFormattedParamValue(tr, fx, i) say("  param", i, n, v) end
local item = reaper.CreateNewMIDIItemInProj(tr, 0, 10) local take = reaper.GetActiveTake(item)
for l in io.lines(dir .. "/notes.txt") do local a, b, n, v = l:match("(%d+) (%d+) (%d+) (%d+)") reaper.MIDI_InsertNote(take, false, false, reaper.MIDI_GetPPQPosFromProjTime(take, a / 48000), reaper.MIDI_GetPPQPosFromProjTime(take, b / 48000), 0, tonumber(n), tonumber(v), true) end
reaper.MIDI_Sort(take)
local env = reaper.GetFXEnvelope(tr, fx, 0, true)
for i, p in ipairs({{0, .35}, {4, .95}, {7, .2}, {10, .7}}) do reaper.InsertEnvelopePoint(env, p[1], p[2], 0, 0, false, true) end reaper.Envelope_SortPoints(env)
reaper.TrackFX_SetParamNormalized(tr, fx, 1, 0.31)
local function later(sec, ready, f) local t = reaper.time_precise() local function w() if reaper.time_precise() - t < sec or not ready() then return reaper.defer(w) end f() end w() end
local function yes() return true end
local function render(file) reaper.GetSetProjectInfo_String(0, "RENDER_FILE", dir, true) reaper.GetSetProjectInfo_String(0, "RENDER_PATTERN", file, true)
  reaper.GetSetProjectInfo_String(0, "RENDER_FORMAT", "ZXZhdyAAAQ==", true) reaper.GetSetProjectInfo(0, "RENDER_SRATE", 48000, true) reaper.GetSetProjectInfo(0, "RENDER_CHANNELS", 2, true)
  reaper.GetSetProjectInfo(0, "RENDER_BOUNDSFLAG", 0, true) reaper.GetSetProjectInfo(0, "RENDER_STARTPOS", 0, true) reaper.GetSetProjectInfo(0, "RENDER_ENDPOS", 10, true) reaper.GetSetProjectInfo(0, "RENDER_SETTINGS", 0, true) reaper.Main_OnCommand(42230, 0) say("rendered", file) end
-- half a second between turning the knob and saving, as with a person: a save in the same instant misses a value that the audio thread has not delivered yet
later(0.5, yes, function()
local _, before = reaper.TrackFX_GetFormattedParamValue(tr, fx, 1) say("before saving: Reso", before)
reaper.Main_SaveProjectEx(0, dir .. "/probe.rpp", 0) render("offline")
reaper.Main_openProject("noprompt:" .. dir .. "/probe.rpp") tr = reaper.GetTrack(0, 0) local _, v = reaper.TrackFX_GetFormattedParamValue(tr, 0, 1) say("after reopening: Reso", v) render("reopened")
-- the evaluation notice stops the transport; the shell script closes it and leaves the file "go"
later(1, function() local f = io.open(dir .. "/go") if f then f:close() return true end return false end, function()
-- realtime: record the track's output while it plays
reaper.InsertTrackAtIndex(1, false) local synth = tr tr = reaper.GetTrack(0, 1) reaper.CreateTrackSend(synth, tr) -- a second track records the synth: an armed track mutes its own items
reaper.SetMediaTrackInfo_Value(tr, "I_RECARM", 1) reaper.SetMediaTrackInfo_Value(tr, "I_RECMODE", 1) reaper.SetMediaTrackInfo_Value(tr, "I_RECMON", 0)
local ok, bs = reaper.GetAudioDeviceInfo("BSIZE", "") local _, mode = reaper.GetAudioDeviceInfo("MODE", "") local _, sr = reaper.GetAudioDeviceInfo("SRATE", "") say("audio device", mode, "block", bs, "rate", sr, "running", reaper.Audio_IsRunning())
reaper.SetEditCurPos(0, false, false) local t0 = reaper.time_precise() reaper.Main_OnCommand(1013, 0)
local function wait() local st = reaper.GetPlayState() if reaper.GetPlayPosition() < 10.05 and reaper.time_precise() - t0 < 14 then return reaper.defer(wait) end
  local u1, u2 = reaper.GetUnderrunTime() say("played to", reaper.GetPlayPosition(), "in", reaper.time_precise() - t0, "s, state", st, "underrun", u1, u2) reaper.Main_OnCommand(40667, 0)
  local n = reaper.CountTrackMediaItems(tr) for i = 0, n - 1 do local it = reaper.GetTrackMediaItem(tr, i) local tk = reaper.GetActiveTake(it) say("item", i, reaper.GetMediaSourceFileName(reaper.GetMediaItemTake_Source(tk)), reaper.GetMediaItemInfo_Value(it, "D_POSITION"), reaper.GetMediaItemInfo_Value(it, "D_LENGTH")) end
  say("done") log:close() reaper.Main_SaveProjectEx(0, dir .. "/live.rpp", 0) reaper.Main_OnCommand(40004, 0) end
wait()
end) end)
