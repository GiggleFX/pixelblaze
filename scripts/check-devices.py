#!/usr/bin/env python3
"""
Check devices.json against the repo:

  - every map and pattern file it names exists
  - the default pattern is one of the type's patterns
  - keepPatterns entries have unique names, and library IDs look like pattern IDs
  - an orientation check names an existing pattern and only mapOptions flags
  - every mapOptions flag is a 'var <flag> = ...' line in the map
  - with the toolchain venv (py_mini_racer), each map, with its options applied,
    returns exactly pixelCount points

Usage, from the repo root:

  tools/.venv/bin/python scripts/check-devices.py     # full check
  python3 scripts/check-devices.py                    # without the map run
"""

import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

try:
    from py_mini_racer import MiniRacer
except ImportError:
    MiniRacer = None


def js_literal(value):
    return "true" if value is True else "false" if value is False else json.dumps(value)


def apply_options(src, options):
    for flag, value in options.items():
        src, n = re.subn(rf"var {flag}\s*=\s*[^\n;]+", f"var {flag} = {js_literal(value)}", src, count=1)
        if n == 0:
            return None, f"no 'var {flag} = ...' line"
    return src, None


def main():
    with open(os.path.join(REPO, "devices.json"), encoding="utf-8") as f:
        data = json.load(f)
    errors = []
    ids = [t["id"] for t in data["types"]]
    if len(ids) != len(set(ids)):
        errors.append("duplicate type ids")

    for t in data["types"]:
        where = t["id"]
        for key in ("id", "name", "pixelCount", "map", "patterns", "defaultPattern"):
            if key not in t:
                errors.append(f"{where}: missing {key}")
        for path in [t.get("map", "")] + t.get("patterns", []):
            if not os.path.isfile(os.path.join(REPO, path)):
                errors.append(f"{where}: {path} not found")
        kept_names = {k.get("name") for k in t.get("keepPatterns", [])}
        if t.get("defaultPattern") not in t.get("patterns", []) and t.get("defaultPattern") not in kept_names:
            errors.append(f"{where}: defaultPattern is neither in patterns nor a kept pattern")
        if len(t.get("patterns", [])) != len(set(t.get("patterns", []))):
            errors.append(f"{where}: a pattern is listed twice")
        kept = t.get("keepPatterns", [])
        names = [k.get("name") for k in kept]
        if not all(names):
            errors.append(f"{where}: a keepPatterns entry has no name")
        if len(names) != len(set(names)):
            errors.append(f"{where}: a keepPatterns name is listed twice")
        installed = {os.path.splitext(os.path.basename(p))[0] for p in t.get("patterns", [])}
        if installed & set(names):
            errors.append(f"{where}: {sorted(installed & set(names))} is both installed and kept")
        for k in kept:
            lib = k.get("library")
            if lib is not None and not re.fullmatch(r"[A-Za-z0-9]{17}", lib):
                errors.append(f"{where}: {k.get('name')}: library ID {lib!r} isn't 17 letters and digits")
        check = t.get("orientation")
        if check:
            if not os.path.isfile(os.path.join(REPO, check.get("pattern", ""))):
                errors.append(f"{where}: orientation pattern {check.get('pattern')} not found")
            if not check.get("expect"):
                errors.append(f"{where}: orientation has no 'expect'")
            for flag in check.get("options", {}):
                if flag not in t.get("mapOptions", {}):
                    errors.append(f"{where}: orientation option {flag} is not in mapOptions")

        map_path = os.path.join(REPO, t.get("map", ""))
        if not os.path.isfile(map_path):
            continue
        with open(map_path, encoding="utf-8") as f:
            src, err = apply_options(f.read(), t.get("mapOptions", {}))
        if err:
            errors.append(f"{where}: {t['map']}: {err}")
            continue
        if MiniRacer:
            ctx = MiniRacer()
            body = re.sub(r"^\s*//[^\n]*\n", "", src.strip(), flags=re.M)
            points = ctx.eval(f"({body})({t['pixelCount']}).length")
            if points != t["pixelCount"]:
                errors.append(f"{where}: map returns {points} points, pixelCount is {t['pixelCount']}")

    for e in errors:
        print("error:", e)
    checked = "files, flags and map sizes" if MiniRacer else "files and flags (no map run: py_mini_racer missing)"
    print(f"{len(data['types'])} device types; checked {checked}; {len(errors)} errors")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
