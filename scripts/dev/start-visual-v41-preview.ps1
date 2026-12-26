[CmdletBinding()]
param(
    [ValidateSet('mock','hybrid','live')][string]$Mode = 'mock',
    [string]$UpstreamUrl,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Resolve-Path (Join-Path $PSScriptRoot '../..'))
if ((git branch --show-current) -ne 'feat/item1088-visual-v41-preview') { throw 'Expected the isolated visual preview branch.' }
if ($env:TORCHLING_PRODUCTION_GOVERNANCE -eq '1') { throw 'Production governance is forbidden.' }
function Assert-LocalPreviewDatabase([string]$Value) {
    $uri = $Value -as [uri]
    if (!$uri -or !$uri.IsAbsoluteUri -or $uri.Scheme -notin @('postgresql','postgres') -or
        $uri.Host -notin @('localhost','127.0.0.1') -or $uri.Query -or $uri.Fragment -or
        $uri.AbsolutePath -notmatch '^/[a-zA-Z0-9_]+$') {
        throw 'Only an isolated loopback PostgreSQL database without connection overrides is permitted.'
    }
    return $uri
}
$database = Assert-LocalPreviewDatabase $env:DATABASE_URL
$null = Assert-LocalPreviewDatabase $env:DOC_ENGINE_DATABASE_URL
if ($env:REALTIME_DATABASE_URL) { $null = Assert-LocalPreviewDatabase $env:REALTIME_DATABASE_URL }
if ($Mode -ne 'mock') {
    $url = $UpstreamUrl -as [uri]
    if (!$url -or !$url.IsAbsoluteUri -or $url.Scheme -ne 'https' -or !$url.IsLoopback -or
        $url.UserInfo -or $url.AbsolutePath -ne '/' -or $url.Query -or $url.Fragment) {
        throw 'Use only a trusted local HTTPS gateway for the isolated preview.'
    }
    if (!($env:TORCHLING_VISUAL_STUDIO_HMAC_KEY_ID -or $env:D6_COMFY_HMAC_KEY_ID) -or
        !($env:TORCHLING_VISUAL_STUDIO_HMAC_SECRET -or $env:D6_COMFY_HMAC_SECRET)) {
        throw 'Missing gateway signing configuration.'
    }
}
$stage = 'yansheng/governance/stage-a'
$path = '50-runtime/22-visual-studio-sessions.sql'
$order = Get-Content -LiteralPath "$stage/00-manifest/order.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$entries = @($order.files | Where-Object { $_.path -eq $path })
if ($entries.Count -ne 1 -or (Get-FileHash -LiteralPath "$stage/$path" -Algorithm SHA256).Hash -ne $entries[0].sha256) {
    throw 'Visual migration is not registered or has changed.'
}
if ($CheckOnly) { Write-Output 'Isolated preview preflight passed.'; return }
$env:TORCHLING_VISUAL_STUDIO_MODE = $Mode
$env:TORCHLING_VISUAL_STUDIO_URL = $UpstreamUrl
$env:TORCHLING_ISOLATED_DRAFTS = '1'
$env:VITE_TORCHLING_V3 = '1'
$env:WEB_ORIGIN = 'http://127.0.0.1:5173'
$env:NODE_ENV = 'development'
# Apply only the audited delta to a pre-provisioned local Stage A instance.
# Use the local migration role configured in psql, independently of application credentials.
$port = if ($database.Port -gt 0) { $database.Port } else { 5432 }
if ($env:PGHOSTADDR -or $env:PGSERVICE) { throw 'PostgreSQL host overrides are not permitted.' }
psql -X -w -v ON_ERROR_STOP=1 -h $database.Host -p $port -d $database.AbsolutePath.TrimStart('/') -f "$stage/$path"
if ($LASTEXITCODE) { throw 'Local migration failed.' }
pnpm --filter '@rakazo/api' --filter '@rakazo/worker' --filter '@rakazo/web' --parallel run dev
exit $LASTEXITCODE
