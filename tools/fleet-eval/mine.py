"""Count error signatures locally. Never emit transcript content or IDs."""

import json
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

patterns = {
    "config": r"Supabase is not configured",
    "python dependency": r"No module named",
    "revision": r"Needed a single revision",
    "closed": r"Target page, context or browser has been closed",
    "negative": r"unexpected argument '-[0-9]",
    **{cmd: rf"\b{cmd}: command not found" for cmd in ["rg", "python", "ruby", "psql"]},
    "missing file": r"file does not exist|path does not exist",
    "inverted range": r"invalid line range: StartLine",
    "render timeout": r"page did not finish loading within",
    "frames": r"not producing screenshot frames",
    "stale tab": r"not found for snapshot",
    "libraries": r"host is missing libraries",
    "cleanup": r"removal safety check denied",
    "literal": r"ripgrep rejected the pattern",
    "permission": r"permission to use (Read|Glob) has been denied",
    "control": r"human controls this browser tab",
    "auth": r"Authentication failed: NOT_AUTHENTICATED",
    "background task": r"task_not_found",
    "patch context": r"failed to find expected lines",
    "timeout": r"timed out|\btimeout \d+ms exceeded",
    "module": r"cannot find (package|module)",
    "resource": r"no space left on device|out of memory|too many open files",
}


def count(source, rows):
    counts = Counter()
    ids = defaultdict(set)
    for key, text in rows:
        label = next(
            (name for name, regex in patterns.items() if re.search(regex, text, re.I)),
            "other",
        )
        counts[label] += 1
        ids[label].add(key)
    print(source, sum(counts.values()), "events (events, distinct threads or files)")
    for k, n in counts.most_common():
        print(k, n, len(ids[k]))


def native(files):
    for path in files:
        with path.open(errors="replace") as stream:
            for line in stream:
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if d.get("type") == "user":
                    for r in d.get("message", {}).get("content", []) or []:
                        if isinstance(r, dict) and r.get("is_error"):
                            yield path, str(r.get("content", ""))
                p = d.get("payload") or {}
                if isinstance(p, dict) and p.get("type") == "function_call_output":
                    s = str(p.get("output", ""))
                    if re.search(r"Process exited with code [1-9]", s):
                        yield path, s


home = Path.home()
db = sqlite3.connect(
    (home / ".t3/userdata/statev2.sqlite").as_uri() + "?mode=ro", uri=True
)
cutoff = sys.argv[1] if len(sys.argv) > 1 else "9999"
print(
    "T3 threads",
    db.execute(
        "select count(*) from orchestration_v2_projection_threads where created_at < ?",
        (cutoff,),
    ).fetchone()[0],
)
rows = db.execute(
    """select thread_id,payload_json from orchestration_v2_projection_turn_items
where status='failed' and type in ('command_execution','dynamic_tool') and updated_at < ?""",
    (cutoff,),
)
count("T3", ((k, str(json.loads(p).get("output", ""))) for k, p in rows))
for folder in (".claude/projects", ".codex/sessions", ".codex/archived_sessions"):
    files = list((home / folder).rglob("*.jsonl"))
    count(f"{folder} ({len(files)} files)", native(files))
