"""Read-only checkout inventory. Never print paths, config values or credentials."""

import importlib.util
import json
import shutil
import subprocess
from pathlib import Path
from tempfile import gettempdir


def inventory(root):
    return {
        "commands": [
            name
            for name in (
                "git",
                "grep",
                "rg",
                "python",
                "python3",
                "node",
                "pnpm",
                "psql",
                "ruby",
                "identify",
            )
            if shutil.which(name)
        ],
        "python_modules": [
            name for name in ("PIL", "openpyxl") if importlib.util.find_spec(name)
        ],
        "checkout_files": [
            name
            for name in (
                "CLAUDE.md",
                "AGENTS.md",
                ".env.local",
                "node_modules",
                "node_modules/playwright",
            )
            if (root / name).exists()
        ],
        "remote_refs": [
            ref
            for ref in ("origin/main", "origin/tests", "origin/staging")
            if shutil.which("git")
            and subprocess.run(
                ["git", "show-ref", "--verify", "--quiet", "refs/remotes/" + ref],
                cwd=root,
                stderr=subprocess.DEVNULL,
            ).returncode
            == 0
        ],
        "free_MiB": {
            label: shutil.disk_usage(path).free // (1024 * 1024)
            for label, path in (("checkout", root), ("tmp", gettempdir()))
        },
    }


if __name__ == "__main__":
    print(json.dumps(inventory(Path.cwd()), indent=2))
