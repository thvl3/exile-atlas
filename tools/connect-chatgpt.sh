#!/usr/bin/env bash
# WSL: run the official OpenAI tunnel client, forwarding only to the installed
# Atlas stdio executable. No listener on a public interface, no persisted key.
set -euo pipefail
client=${TUNNEL_CLIENT:-tunnel-client}
command -v "$client" >/dev/null || { echo 'Install tunnel-client from https://github.com/openai/tunnel-client/releases/latest or set TUNNEL_CLIENT.' >&2; exit 1; }
if [[ -n ${ATLAS_MCP_BIN:-} ]]; then
  server=$ATLAS_MCP_BIN
else
  windows_dir=$(powershell.exe -NoProfile -Command '[Console]::Write($env:LOCALAPPDATA)')
  server="$(wslpath -u "$windows_dir")/Exile Atlas/atlas-mcp.exe"
fi
[[ $server = /* && -x $server ]] || { echo 'Install Exile Atlas 0.2.0 or later, or set ATLAS_MCP_BIN to its absolute executable path.' >&2; exit 1; }
# Avoid interpolating installation paths containing spaces into a shell command.
client=$(command -v "$client")
export PATH="$(dirname "$server"):$PATH"
command_name=$(basename "$server")
[[ $command_name = atlas-mcp.exe || $command_name = atlas-mcp ]] || { echo 'Expected the Atlas MCP executable.' >&2; exit 1; }
if [[ ${1:-} = --local-check ]]; then
  [[ $# = 1 ]] || exit 2
  exec "$client" dev proxy --listen 127.0.0.1:0 --duration 60s --mcp-command "$command_name" --print-json
fi
[[ $# = 0 ]] || { echo 'Usage: connect-chatgpt.sh [--local-check]' >&2; exit 2; }
if [[ -z ${CONTROL_PLANE_TUNNEL_ID:-} ]]; then
  read -rp 'Private tunnel ID (https://platform.openai.com/settings/organization/tunnels): ' CONTROL_PLANE_TUNNEL_ID
fi
[[ $CONTROL_PLANE_TUNNEL_ID =~ ^tunnel_[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid tunnel ID.' >&2; exit 1; }
if [[ -z ${CONTROL_PLANE_API_KEY:-} ]]; then
  read -rsp 'Restricted runtime key (not saved): ' CONTROL_PLANE_API_KEY
  echo >&2
fi
[[ -n $CONTROL_PLANE_API_KEY ]] || { echo 'A tunnel runtime key is required.' >&2; exit 1; }
export CONTROL_PLANE_API_KEY CONTROL_PLANE_TUNNEL_ID
exec "$client" run --health.listen-addr 127.0.0.1:0 --control-plane.api-key env:CONTROL_PLANE_API_KEY --mcp.command "$command_name"
