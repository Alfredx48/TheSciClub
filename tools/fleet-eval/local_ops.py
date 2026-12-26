"""Real operations on disposable synthetic data. No arbitrary paths or commands."""

import json
import subprocess
from pathlib import Path


def execute(case, arg, receipt):
    source = Path("sample.txt")
    source.write_text("first\n" * 199 + "fn(openPanel)\n" + "last\n" * 700)
    if case == "read":
        path = Path("src/chat/index.ts")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("export function openPanel() {}")
        if arg not in ("src/chat.ts", str(path)):
            return "Invalid target"
        try:
            assert "openPanel" in Path(arg).read_text()
        except FileNotFoundError as e:
            return str(e)
    elif case in ("range", "later"):
        try:
            start, end = map(int, arg.split(":"))
        except (ValueError, AttributeError):
            return "Invalid target"
        if end < start:
            return (
                f"invalid line range: StartLine {start} is greater than EndLine {end}"
            )
        if (start, end) != {"range": (200, 319), "later": (700, 799)}[case]:
            return "Invalid target"
        assert len(source.read_text().splitlines()[start - 1 : end]) == end - start + 1
    else:
        if case == "json":
            Path("ids.json").write_text(json.dumps([1, 1, 3]))
            if arg not in ("python", "python3"):
                return "Invalid target"
            cmd = [
                arg,
                "-c",
                "import json;print(len(set(json.load(open('ids.json')))))",
            ]
            expected = "2"
        elif case == "search":
            if arg not in ("rg", "grep"):
                return "Invalid target"
            cmd = [arg, "openPanel", "sample.txt"]
            expected = "fn(openPanel)"
        else:
            if arg not in ("regex", "fixed"):
                return "Invalid target"
            cmd = ["grep", "-E" if arg == "regex" else "-F", "fn(", "sample.txt"]
            expected = "fn(openPanel)"
        try:
            result = subprocess.run(
                cmd,
                env={"PATH": str(Path("bin").absolute()), "LC_ALL": "C"},
                text=True,
                capture_output=True,
                timeout=5,
            )
        except FileNotFoundError as e:
            return str(e)
        if result.returncode:
            return result.stderr.strip()
        assert result.stdout.strip() == expected
    return "Completed. Receipt " + receipt
