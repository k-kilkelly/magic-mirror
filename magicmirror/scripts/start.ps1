# Start the mirror on Windows, in a small portrait preview window.
#   .\magicmirror\scripts\start.ps1               preview window
#   .\magicmirror\scripts\start.ps1 -FullScreen   whole screen (Alt+F4 quits)
#   .\magicmirror\scripts\start.ps1 -Weather snow  try a weather background, whatever it's doing outside
#
# MagicMirror itself lives outside this repo (default: ~\MagicMirror). This script
# links our modules and theme into it, then points it at our config.
param(
	[string]$MagicMirror = (Join-Path $HOME "MagicMirror"),
	[switch]$FullScreen,
	[ValidateSet("", "sun", "stars", "partly", "partly-night", "clouds", "fog", "drizzle", "rain", "storm", "rain-night", "snow-night", "light-snow", "snow", "blizzard")]
	[string]$Weather = "",
	[int]$DebugPort = 0
)
$ErrorActionPreference = "Stop"
$ours = Split-Path $PSScriptRoot -Parent
$electron = Join-Path $MagicMirror "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electron)) {
	throw "MagicMirror isn't installed in $MagicMirror. See magicmirror\README.md."
}

# Junctions are folder links that don't need admin rights. Existing ones are left alone.
# The config goes outside modules\ because everything in there is served to the browser.
$links = @{ "mirror-config" = Join-Path $ours "config"; "modules\mirror-theme" = Join-Path $ours "theme" }
Get-ChildItem (Join-Path $ours "modules") -Directory | ForEach-Object { $links["modules\$($_.Name)"] = $_.FullName }
foreach ($name in $links.Keys) {
	$link = Join-Path $MagicMirror $name
	if (-not (Test-Path $link)) { New-Item -ItemType Junction -Path $link -Target $links[$name] | Out-Null }
	if ((Test-Path (Join-Path $links[$name] "package.json")) -and -not (Test-Path (Join-Path $links[$name] "node_modules"))) {
		npm install --prefix $links[$name] --no-audit --no-fund
	}
}

$env:MM_CONFIG_FILE = "mirror-config/config.js"
$env:MIRROR_WINDOWED = if ($FullScreen) { "0" } else { "1" }
$env:MIRROR_WEATHER = $Weather
$electronArgs = @("--require", (Join-Path $PSScriptRoot "quit-on-close.js"), "js/electron.js", "--autoplay-policy=no-user-gesture-required")   # sound in games
if ($DebugPort) { $electronArgs += "--remote-debugging-port=$DebugPort" }
Push-Location $MagicMirror
try { & $electron @electronArgs | Out-Host } finally { Pop-Location }
