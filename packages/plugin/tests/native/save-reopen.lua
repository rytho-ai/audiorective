-- Run in REAPER on macOS with both instruments installed as AU and VST3.
-- Use a new project tab. Leave the test project open for inspection.
local r = reaper
local names = {
  "AUi: Draw Synth (Rytho)", "AUi: Mochi (Rytho)",
  "VST3i: Draw Synth (Rytho)", "VST3i: Mochi (Rytho)",
}
r.Main_OnCommand(40859, 0) -- New project tab
assert(r.CountTracks(0) == 0 and r.IsProjectDirty(0) == 0, "Expected a blank project")
local path = os.tmpname()
os.remove(path)
path = path .. ".rpp"
for i, name in ipairs(names) do
  r.InsertTrackAtIndex(i - 1, true)
  assert(r.TrackFX_AddByName(r.GetTrack(0, i - 1), name, false, -1) == 0, name)
end
for pass = 1, 3 do
  for i, name in ipairs(names) do
    local track = r.GetTrack(0, i - 1)
    local value = 0.2 * pass + 0.01 * i
    assert(r.TrackFX_SetParamNormalized(track, 0, 1, value), name)
    r.TrackFX_EndParamEdit(track, 0, 1)
    -- No defer, playback or sleep between the edit and the save.
    r.Main_SaveProjectEx(0, path, 0)
    assert(r.file_exists(path), path)
    r.Main_openProject("noprompt:" .. path)
    local actual = r.TrackFX_GetParamNormalized(r.GetTrack(0, i - 1), 0, 1)
    assert(math.abs(actual - value) < 0.00001, name .. " saved " .. actual .. " instead of " .. value)
  end
end
r.ShowConsoleMsg("12 immediate save/reopen checks passed: " .. path .. "\n")
