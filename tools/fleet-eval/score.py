"""Print case outcomes and compare matching runs."""

import json
import sys
from collections import Counter

expected = None
for filename in sys.argv[1:]:
    with open(filename) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    if not rows:
        sys.exit("Empty run")
    keys = Counter((x["case"], x.get("resume"), x.get("local", False)) for x in rows)
    if expected is not None and keys != expected:
        sys.exit("Different case sets or repeat counts")
    expected = keys
    print(filename, len(rows), "trials")
    for key in ("clean", "done", "reproduced", "error"):
        print(key, sum(bool(x.get(key)) for x in rows))
    print(
        "Historical errors",
        dict(Counter(x["case"] for x in rows if x.get("reproduced"))),
    )
    print("Incomplete", dict(Counter(x["case"] for x in rows if not x.get("done"))))
