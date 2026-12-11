// Tauri runs this hook before Cargo copies sidecars. Follow its target triple,
// including WSL cross-builds, rather than inferring a binary from the host OS.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const target = process.env.TAURI_ENV_TARGET_TRIPLE;
if (!target || !/^[\w.-]+$/.test(target)) throw Error('Build the desktop through the Tauri CLI');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = execFileSync('cargo', [
  'build', '--locked', '--release', '--target', target, '-p', 'atlas-mcp', '--message-format=json-render-diagnostics',
], {cwd: root, encoding:'utf8', maxBuffer: 16 * 1024 * 1024, stdio:['ignore','pipe','inherit']});
const binary = output.trim().split('\n').map(line=>JSON.parse(line)).find(entry =>
  entry.reason === 'compiler-artifact' && entry.target.name === 'atlas-mcp' && entry.executable);
if (!binary) throw Error('Missing atlas-mcp executable');
const directory = join(root, 'apps/desktop/src-tauri/binaries');
mkdirSync(directory,{recursive:true});
copyFileSync(binary.executable, join(directory, `atlas-mcp-${target}${target.includes('windows') ? '.exe' : ''}`));
