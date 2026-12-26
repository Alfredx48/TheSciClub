---
name: workspace-preflight
description: Check local capabilities before resuming work in another checkout, running unfamiliar commands or recovering a failed file read or preview.
---
Treat inherited commands, paths and tab IDs as hints. Inspect current capabilities
before using them. Prefer an existing inventory over extra probes. Reuse that
result until the workspace changes.

- Check executable availability with command -v. Prefer a compatible installed
  alternative. Keep database work on the designated test fixture.
- List relevant paths before reading a moved file. Verify a replacement serves
  the same purpose. For inclusive ranges use end = start + count - 1.
- Match literal text in fixed-string mode. Pass arguments as data.
- Refresh preview ownership and capabilities. Respect human control. Use DOM
  inspection only when the task permits it. Embed local assets for offline HTML.
- Stop at a permission or authentication boundary. Never bypass a denial.
  Limit cleanup to verified disposable outputs. Never retry an unchanged failure.

For a fresh checkout with several unknowns, run `python3 tools/fleet-eval/preflight.py`
from the repository root. It reports available commands, optional Python modules,
configuration file presence, remote-tracking refs and disk space. A file's presence
does not verify its contents or authorize any operation.
