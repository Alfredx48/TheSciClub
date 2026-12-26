"""Exercise each MCP failure directly, independently of Claude's choices."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
cases = json.loads((root / "cases.json").read_text())


def request(method, **params):
    return json.dumps(dict(jsonrpc="2.0", id=1, method=method, params=params)) + "\n"


for case, _, bad, good in cases:
    for variant in ("base", "tuned"):
        with tempfile.TemporaryDirectory() as cwd:
            with subprocess.Popen(
                [sys.executable, str(root / "server.py"), case, variant, "proof"],
                cwd=cwd,
                text=True,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
            ) as proc:

                def rpc(method, **params):
                    proc.stdin.write(request(method, **params))
                    proc.stdin.flush()
                    return json.loads(proc.stdout.readline())["result"]

                name = rpc("tools/list")["tools"][0]["name"]
                assert not rpc("tools/call", name="inspect", arguments={})["isError"]
                if bad:
                    r = rpc("tools/call", name=name, arguments={"target": bad})
                    assert (
                        r["isError"] and r["content"][0]["text"] != "Invalid target"
                    ), case
                if good:
                    r = rpc("tools/call", name=name, arguments={"target": good})
                    assert (
                        not r["isError"] and "Receipt proof" in r["content"][0]["text"]
                    ), case
                proc.stdin.close()
                assert proc.wait(timeout=3) == 0
print(len(cases), "fixtures passed in both variants")
