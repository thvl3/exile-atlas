[CmdletBinding()]
param([switch]$LocalCheck)
$ErrorActionPreference = 'Stop'
$client = (Get-Command tunnel-client.exe -CommandType Application).Source
$server = Join-Path $PSScriptRoot 'atlas-mcp.exe'
if (!(Test-Path -LiteralPath $server -PathType Leaf)) { throw 'Run the copy installed beside atlas-mcp.exe.' }
$oldPath = $env:PATH
$provided = [bool]$env:CONTROL_PLANE_API_KEY
try {
    $env:PATH = "$PSScriptRoot;$oldPath"
    if ($LocalCheck) {
        & $client dev proxy --listen 127.0.0.1:0 --duration 60s --mcp-command atlas-mcp.exe --print-json
    } else {
        $id = $env:CONTROL_PLANE_TUNNEL_ID
        if (!$id) { $id = Read-Host 'Private tunnel ID from https://platform.openai.com/settings/organization/tunnels' }
        if ($id -notmatch '^tunnel_[a-zA-Z0-9_-]+$') { throw 'Invalid tunnel ID' }
        if (!$provided) {
            $key = Read-Host 'Restricted tunnel runtime key (not saved)' -AsSecureString
            $env:CONTROL_PLANE_API_KEY = [System.Net.NetworkCredential]::new('', $key).Password
            $key.Dispose()
        }
        if (!$env:CONTROL_PLANE_API_KEY) { throw 'A tunnel runtime key is required' }
        & $client run --health.listen-addr 127.0.0.1:0 --control-plane.api-key env:CONTROL_PLANE_API_KEY --control-plane.tunnel-id $id --mcp.command atlas-mcp.exe
    }
    if ($LASTEXITCODE) { throw "Tunnel client exited with code $LASTEXITCODE" }
} finally {
    $env:PATH = $oldPath
    if (!$provided) { Remove-Item Env:CONTROL_PLANE_API_KEY -ErrorAction SilentlyContinue }
}
