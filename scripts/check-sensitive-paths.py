#!/usr/bin/env python3
"""Fail when a change introduces files that belong outside source control.

Only examines added/copied/modified/renamed paths in the PR diff, not historical
files already committed before this guard existed. Content secret scanning
should be enabled separately in GitHub.
"""
from __future__ import annotations

import pathlib
import subprocess
import sys

BLOCKED_NAMES = {"master.key", "vault-payloads.json", ".env"}
BLOCKED_SUFFIXES = (".pem", ".p12", ".pfx", ".jks", ".keystore", ".sqlite", ".sqlite3", ".dump")
BLOCKED_DIRS = {".data", ".backup", "mongodump", "dump"}


def forbidden(path: str) -> bool:
    parts = pathlib.PurePosixPath(path).parts
    name = parts[-1].lower()
    lower_parts = [part.lower() for part in parts]
    return (
        name in BLOCKED_NAMES
        or name.startswith(".env.") and name != ".env.example"
        or name.endswith(BLOCKED_SUFFIXES)
        or any(part in BLOCKED_DIRS or part.startswith(".data.backup-") for part in lower_parts[:-1])
    )


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: check-sensitive-paths.py BASE_SHA HEAD_SHA", file=sys.stderr)
        return 2
    base, head = sys.argv[1:]
    try:
        result = subprocess.run(
            ["git", "diff", "--name-only", "-z", "--diff-filter=ACMR", f"{base}...{head}"],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    except subprocess.CalledProcessError as exc:
        print("Unable to inspect pull request diff:", exc.stderr.decode(errors="replace"), file=sys.stderr)
        return 2

    paths = [p.decode("utf-8", errors="replace") for p in result.stdout.split(b"\0") if p]
    blocked = sorted(p for p in paths if forbidden(p))
    if blocked:
        print("ERROR: This pull request adds or changes prohibited sensitive paths:")
        for path in blocked:
            print(f"  - {path}")
        print("Store secrets and backups outside Git. If credentials were committed, rotate them.")
        return 1
    print(f"Sensitive path guard passed ({len(paths)} changed paths inspected).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
