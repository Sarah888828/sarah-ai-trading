// Stop hook: if this turn edited a code file, run `npm test` (about 4s) before Claude finishes.
// Skips when nothing was edited, and when Claude is already continuing because of this hook (stop_hook_active).
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const CODE_FILE = /\.(m?js|cjs|ts|json|html|css|sql|toml)$/i;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// True when a code file was edited after the last real user prompt in the transcript (JSONL).
export function editedCodeThisTurn(jsonl) {
  let edited = false;
  for (const line of String(jsonl).split('\n')) {
    let entry; try { entry = JSON.parse(line); } catch { continue; }
    const content = entry?.message?.content;
    if (entry.type === 'user') {
      const isPrompt = typeof content === 'string' || (Array.isArray(content) && content.some(c => c.type !== 'tool_result'));
      if (isPrompt) edited = false;
    } else if (entry.type === 'assistant' && Array.isArray(content)) {
      for (const c of content)
        if (c.type === 'tool_use' && EDIT_TOOLS.has(c.name) && CODE_FILE.test(c.input?.file_path || c.input?.notebook_path || '')) edited = true;
    }
  }
  return edited;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let event;
  try { event = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
  if (event.stop_hook_active) process.exit(0);
  let transcript = '';
  try { transcript = readFileSync(event.transcript_path, 'utf8'); } catch { process.exit(0); }
  if (!editedCodeThisTurn(transcript)) process.exit(0);
  const cwd = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();
  const run = spawnSync('npm test', { cwd, shell: true, encoding: 'utf8', timeout: 240000 });
  if (run.status === 0) process.exit(0);
  const tail = `${run.stdout || ''}${run.stderr || ''}`.split('\n').filter(l => /not ok|fail|Error|✖/.test(l)).slice(-15).join('\n');
  process.stdout.write(JSON.stringify({ decision: 'block', reason: `코드를 고친 뒤 npm test가 실패했습니다. 고치고 다시 확인하세요.\n${tail}` }));
  process.exit(0);
}
