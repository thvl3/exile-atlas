import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Copy } from 'lucide-react';

function Command({ text }: { text:string }) {
  const [copied, setCopied] = useState('');
  return <div className="atlas-command">
    <code>{text}</code>
    <button className="quartz" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setCopied('Copied'); }
      catch { setCopied('Select and copy the command manually.'); }
    }}><Copy size={14} aria-hidden /> Copy</button>
    {copied && <span role="status">{copied}</span>}
  </div>;
}

export function AssistantSetup() {
  const [folder, setFolder] = useState<string>();
  const [error, setError] = useState('');
  const [proposals, setProposals] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string>('assistant_folder').then(setFolder, cause => setError(String(cause)));
  }, []);
  const path = folder?.replaceAll("'", "''");
  return <section className="atlas-integrations" aria-labelledby="assistant-title">
    <h2 id="assistant-title">Assistant connections · MCP</h2>
    <p>Tools read saved Atlas data, not the running game. Your assistant can receive character details, equipment, inventory, build notes and any linked PoB snapshot. Only connect a trusted client.</p>
    {error && <p role="alert">{error}</p>}
    {!isTauri() && <p>Open the installed Windows app for setup commands.</p>}
    {path && <>
      <details>
        <summary>Codex · local connection</summary>
        <p>Run in PowerShell with Codex installed. Start a new Codex session and ask “What should I do next in Exile Atlas?”</p>
        <label><input type="checkbox" checked={proposals} onChange={e => setProposals(e.currentTarget.checked)} /> Include proposal submissions</label>
        <p>{proposals ? 'Only you can accept an edit under Build review → Assistant inbox.' : 'Read and preview only. No requests are stored.'}</p>
        <Command key={String(proposals)} text={`codex mcp add exile-atlas -- '${path}\\atlas-mcp.exe'${proposals ? ' --allow-proposals' : ''}`} />
        <p>Disconnect with <code>codex mcp remove exile-atlas</code> in the same environment.</p>
      </details>
      <details>
        <summary>ChatGPT · private tunnel</summary>
        <p>Use a private OpenAI tunnel associated with your workspace. Install OpenAI’s tunnel-client on PATH and run this in PowerShell. Enter the tunnel ID and restricted key in the terminal, never in chat.</p>
        <Command text={`& '${path}\\Connect-ChatGPT.ps1'`} />
        <p>In ChatGPT Plugins, add a custom MCP server via Tunnel. Anyone granted access to that connection can query this profile. The launcher is read-only. Stop it with Ctrl+C.</p>
      </details>
    </>}
  </section>;
}
