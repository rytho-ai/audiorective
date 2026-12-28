-- Run in REAPER with both instruments installed. Leave the test tab open for inspection.
local r = reaper
local names = {
  "VST3i: Draw Synth (Rytho)", "VST3i: Mochi (Rytho)",
  "CLAPi: Draw Synth (Rytho)", "CLAPi: Mochi (Rytho)",
}
if r.GetOS():match("OSX") or r.GetOS():match("macOS") then
  table.insert(names, "AUi: Draw Synth (Rytho)")
  table.insert(names, "AUi: Mochi (Rytho)")
end
r.Main_OnCommand(40859, 0) -- New project tab
assert(r.CountTracks(0) == 0 and r.IsProjectDirty(0) == 0, "Expected a blank project")
local path = os.tmpname()
os.remove(path)
path = path .. ".rpp"
for i, name in ipairs(names) do
  r.InsertTrackAtIndex(i - 1, true)
  assert(r.TrackFX_AddByName(r.GetTrack(0, i - 1), name, false, -1) == 0, name)
end
local function check(step)
  if step == 3 * #names then
    r.ShowConsoleMsg(step .. " save/reopen checks passed: " .. path .. "\n")
    return
  end
  local i = step % #names + 1
  local name = names[i]
  local track = r.GetTrack(0, i - 1)
  local value = 0.2 * (1 + math.floor(step / #names)) + 0.01 * i
  assert(r.TrackFX_SetParamNormalized(track, 0, 1, value), name)
  r.TrackFX_EndParamEdit(track, 0, 1)
  local deadline = r.time_precise() + 3
  local function save()
    assert(r.ValidatePtr2(0, track, "MediaTrack*"), "Test tab changed")
    -- REAPER queues CLAP edits until after the script returns. AU and VST3
    -- must still save immediately, before another audio block or defer.
    if name:match("^CLAP") and math.abs(r.TrackFX_GetParamNormalized(track, 0, 1) - value) >= 0.00001 then
      assert(r.time_precise() < deadline, name .. " never received the edit")
      r.defer(save)
      return
    end
    r.Main_SaveProjectEx(0, path, 0)
    assert(r.file_exists(path), path)
    r.Main_openProject("noprompt:" .. path)
    local actual = r.TrackFX_GetParamNormalized(r.GetTrack(0, i - 1), 0, 1)
    assert(math.abs(actual - value) < 0.00001, name .. " saved " .. actual .. " instead of " .. value)
    check(step + 1)
  end
  save()
end
check(0)
