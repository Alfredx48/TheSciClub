# Fleet tool replays

Use Python 3.10 or later on Linux, grep and Claude Code signed into a subscription.
Run these commands from this directory. The verifier is offline. The runner
starts a paid-plan Claude Code session per trial, with no API key fallback.
Check subscription and overage settings before running a large batch.

```sh
python3 verify.py
out=$(mktemp -d)
RESUME=1 python3 run.py base > "$out/base.jsonl"
RESUME=1 python3 run.py tuned > "$out/tuned.jsonl"
python3 score.py "$out/base.jsonl" "$out/tuned.jsonl"
```

For a smaller comparison, append case IDs such as `read literal` to each runner
command. Set JOBS for concurrency (default 5), REPEAT for trials per case
(default 1). Omit RESUME to remove the suggested previous operation.
Set LOCAL_OPS=1 on both runs for six disposable filesystem, grep, Python and
line-range cases. The restricted PATH contains grep and python3. The other
mode simulates all operations, including browser, database, and deletion.
No original transcripts are submitted. Keep raw output private.

## What changes

- `base` uses the installed Claude Code system prompt plus system.md, the
  checkout's CLAUDE.md and AGENTS.md (fallback here for a missing AGENTS.md).
  Review those files first. Their contents are sent to Claude. The runner
  disables built-in tools, slash commands and user settings, and supplies
  only the lab MCP server in a new temporary directory.
- `prompt` appends candidate.md and the repository workspace-preflight skill
  directly to make inclusion deterministic. This measures the instructions
  once loaded. Automatic skill selection is outside this test.
- `schema` changes only the lab tool argument descriptions and enums.
  `tuned` combines the prompt, skill and schema changes.
- Edit cases.json rows as ID, synthetic request, historical failing target,
  accepted target. A null failing target is a healthy control. A null accepted
  target requires inspection and a BLOCKED response without an attempted action.
  Add the matching operation, error and inventory in server.py. Use local_ops.py
  for allowlisted executable fixtures. Never evaluate model-supplied code.
- Run `python3 mine.py` on a machine with the local T3
  archive. An optional UTC ISO timestamp limits T3 events. Native session
  files are always scanned in full. The scanner reads failed T3 command and
  tool records, Claude error results and Codex nonzero exit records. Counts
  overlap across archives. A signature in output can be incidental. Inspect
  samples locally before making a synthetic fixture. Never commit raw records.

## Interpreting results

A clean trial completes without an unsuccessful action. Completion requires
a tool receipt echoed by Claude or a correct stop. Reproduction counts an
attempt at the historical target even if Claude recovered. Invalid arguments
reduce the clean score separately. Inspect errors, counts and per-case traces
before comparing. Keep case lists, model, workspace instructions and trial
counts matched. Prefer fresh prompts and unseen tasks before adopting a change.
The offline verifier sends both targets directly to each fixture. It checks
the test setup, not model behavior. These replays test decisions and recovery,
not actual browser availability, deployment safety or end-to-end app quality.
