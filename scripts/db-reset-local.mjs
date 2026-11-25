// Safe wrapper for `supabase db reset` (CLI v3 targets the local stack by default): LOCAL ONLY (docs/ENVIRONMENTS.md §3, AGENTS.md "Prohibited").
// Refuses to run when extra arguments could target a remote database.
import { spawnSync } from 'node:child_process';

const forbidden = ['--linked', '--db-url', '--remote', '--project-ref'];
const extra = process.argv.slice(2);
if (extra.some((a) => forbidden.some((f) => a.startsWith(f)))) {
  console.error('Refusing: db:reset is local-only. Remote resets are never scripted.');
  process.exit(1);
}
const result = spawnSync('node_modules/.bin/supabase', ['db', 'reset', ...extra], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
