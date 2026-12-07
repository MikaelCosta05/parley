<#
.SYNOPSIS
  Makes the Definitive Mod Manager (DMM) data mod of a Parley dialogue pack.

.DESCRIPTION
  Reads <pack>\dialogue.json and writes "<Out>\Parley - <Pack name>\", ready for DMM's mods folder. The mod adds
  Parley's "Talk" option (interaction 1950001, created by "Parley - Base") to every NPC listed in "npcs". It reads
  nothing from the game. Publish this folder (zipped) together with your pack.

  Each NPC can be a name ("NHW_Beggar_3773") or an object with its record key
  ({ "name": "NHW_Beggar_3773", "key": 3773 }). Parley shows both for the NPC you are looking at: see MODDING.md.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File make_pack_mod.ps1 -Pack "C:\...\bin64\Parley\packs\blacksmith"
#>
param(
    [Parameter(Mandatory = $true)][string]$Pack,
    [string]$Out = "",
    [string]$Author = "",
    [string]$Version = "1.0.0",
    [string]$Description = ""
)
$ErrorActionPreference = 'Stop'
$TalkKey = 1950001
$packDir = (Resolve-Path $Pack).Path
$json = Join-Path $packDir 'dialogue.json'
if (-not (Test-Path $json)) { throw "No dialogue.json in $packDir" }
$d = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
$packName = Split-Path $packDir -Leaf
$display = if ($d.display_name) { [string]$d.display_name } else { $packName }
if (-not $d.npcs -or @($d.npcs).Count -eq 0) { throw "dialogue.json has no npcs" }
if ($d.ctrl_menu -eq $false) { Write-Warning "ctrl_menu is false in this pack: the Talk option is still added, Parley ignores it." }

$intents = New-Object System.Collections.ArrayList
foreach ($npc in @($d.npcs)) {
    if ($npc -is [string]) { $name = $npc; $key = $null }
    else { $name = [string]$npc.name; $key = $npc.key }
    foreach ($field in 'interaction_info_list', 'interaction_info_list_with_recursive_child') {
        $i = [ordered]@{ entry = $name }
        if ($null -ne $key) { $i.key = [int64]$key }
        $i.op = 'list_append'; $i.field = $field; $i.new = $TalkKey
        [void]$intents.Add($i)
    }
}

$modName = "Parley - $display"
if (-not $Out) { $Out = Join-Path $packDir 'dmm' }
# A JSON-only mod: modinfo.json and the field JSON side by side (DMM lists it as "<folder>/Parley.field.json").
$root = Join-Path $Out $modName
if (Test-Path $root) { Remove-Item $root -Recurse -Force }
New-Item -ItemType Directory -Force $root | Out-Null
if (-not $Description) { $Description = "Parley dialogue pack: talk to $display. Requires Parley (Parley.asi, the Parley BSX engine and the Parley - Base data mod)." }
$info = [ordered]@{
    title = $modName; name = $modName; version = $Version; author = $Author; description = $Description
    game_version = '2.06.01'; game_build = '1.0.0.3850'; requires = @('Parley - Base'); requires_dlc = $false
}
$field = [ordered]@{
    modinfo = $info; format = 3; format_minor = 1
    targets = @([ordered]@{ file = 'characterinfo.pabgb'; intents = $intents })
}
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $root 'modinfo.json'), ($info | ConvertTo-Json -Depth 5), $utf8)
[IO.File]::WriteAllText((Join-Path $root 'Parley.field.json'), ($field | ConvertTo-Json -Depth 8), $utf8)
Write-Host "Made $root ($(@($d.npcs).Count) NPC(s)). Copy it into <game>\mods and enable it in DMM."
