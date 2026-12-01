#!/usr/bin/env python3
"""
Set up a 5-sided 16x16 LED cube Pixelblaze from scratch, in one pass:

  1. Name the device, set the pixel count (default 1280) and the max
     brightness limit (default 50%).
  2. Upload the pixel map (default: pixelmaps/cube-top-last.js -- the four
     sides wired first, the top panel (face 5) last).
  3. Install the repo's cube patterns, replacing any existing pattern of the
     same name so re-running is safe.
  4. Delete the stock tutorial patterns ("Example..." and "An Intro to...").
  5. Start a pattern (Firebox 3D by default) so the orientation can be checked
     by eye: flames should rise from the bottom toward the top panel. If they
     burn downward, re-run with --flip.

Usage (from the repo root, with the toolchain venv):

  tools/.venv/bin/python scripts/setup-cube.py 192.168.68.113 "Lightcube 2 (audio)"
  tools/.venv/bin/python scripts/setup-cube.py <ip> <name> --map pixelmaps/cube.js
  tools/.venv/bin/python scripts/setup-cube.py <ip> <name> --flip

  tools/.venv/bin/python scripts/setup-cube.py <ip> <name> --pixels 1024 --map pixelmaps/cuboid.js --max-brightness 35

IP addresses on this network move around, so the script prints the device's
current name and settings before changing anything, and refuses to touch a
device that already has a different, non-factory name (i.e. one that doesn't
start with "Pixelblaze_") unless --force is given -- so a stale IP can't wipe
some other configured device. Use --force to deliberately rename one.

See CLAUDE.md for the pixelblaze-client gotchas this script works around
(transient connection failures, fire-and-forget deletes, the 10-minute
pattern-list cache, and the need to call _close()).
"""

import argparse
import base64
import os
import re
import sys
import time

from pixelblaze import Pixelblaze
from py_mini_racer import MiniRacer  # ships with pixelblaze-client

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Patterns that suit the cube. 3D patterns use the map; the 1D sound patterns
# are wave fields that read fine across the cube's serpentine panels.
CUBE_PATTERNS = [
    "Cube Fire 3D.js",
    "Firebox 3D.js",
    "Lava Lamp 3D.js",
    "Cosmic Giggle Beacon.js",
    "Sound - Cube Frequency Bands 3D.js",
    "Sound - Fast Pulse 3D.js",
    "Sound - Spotlights 3D.js",
    "Sound - Coronal Mass Ejection.js",
    "Sound - Edgeburst.js",
    "Sound - Marching Rainbow.js",
    "Sound - Millipede.js",
    "Sound - Oasis.js",
    "Sound - Lightning ZAP.js",
]

DELETE_PREFIXES = ("Example", "An Intro to")

DEFAULT_PIXELS = 1280          # 5 faces x 16x16
DEFAULT_MAX_BRIGHTNESS = 50    # percent
FACTORY_NAME_PREFIX = "Pixelblaze_"

# savePattern() requires a preview JPEG; any JPEG will do. This is a 100x150
# dark-purple placeholder. The Pixelblaze regenerates a real preview the next
# time the pattern is saved from its web editor.
PREVIEW_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QCARXhpZgAATU0AKgAAAAgABAEaAAUAAAABAAAAPgEbAAUA"
    "AAABAAAARgEoAAMAAAABAAIAAIdpAAQAAAABAAAATgAAAAAAAABIAAAAAQAAAEgAAAABAAOgAQAD"
    "AAAAAQABAACgAgAEAAAAAQAAAGSgAwAEAAAAAQAAAJYAAAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJ"
    "TQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIAJYAZAMBIgACEQEDEQH/"
    "xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMA"
    "BBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVG"
    "R0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0"
    "tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEB"
    "AQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2Fx"
    "EyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZ"
    "WmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TF"
    "xsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAICAgICAgMCAgMFAwMDBQYFBQUF"
    "BggGBgYGBggKCAgICAgICgoKCgoKCgoMDAwMDAwODg4ODg8PDw8PDw8PDw//2wBDAQICAgQEBAcE"
    "BAcQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/"
    "3QAEAAf/2gAMAwEAAhEDEQA/APxPooooPuAooooAKKKKACiiigAooooAKKKKACiiigD/0PxPoooo"
    "PuAooooAKKKKACiiigAooooAKKKKACiiigD/0fxPooooPuAooooAKKKKACiiigAooooAKKKKACii"
    "igD/0vxPooooPuAooooAKKKKACiiigAooooAKKKKACiiigD/0/xPooooPuAooooAKKKKACiiigAo"
    "oooAKKKKACiiigD/1PxPooooPuAooooAKKKKACiiigAooooAKKKKACiiigD/1fxPooooPuAooooA"
    "KKKKACiiigAooooAKKKKACiiigD/1vxPooooPuAooooAKKKKACiiigAooooAKKKKACiiigD/1/xP"
    "ooooPuAooooAKKKKACiiigAooooAKKKKACiiigD/0PxPooooPuAooooAKKKKACiiigAooooAKKKK"
    "ACiiigD/2Q=="
)


def retry(what, fn, attempts=5, delay=3):
    """Run fn(), retrying on the transient failures this client is prone to."""
    for i in range(attempts):
        try:
            return fn()
        except Exception as e:
            if i == attempts - 1:
                raise
            print(f"  {what}: {type(e).__name__}: {str(e)[:100]} -- retrying")
            time.sleep(delay)


def connect(ip):
    # A device with its websocket slots full resets connections for a while;
    # give it a generous window before giving up.
    for i in range(10):
        try:
            return Pixelblaze(ip)
        except Exception as e:
            print(f"  connect: {e} -- retrying ({i + 1}/10)")
            time.sleep(8)
    sys.exit(f"Could not connect to {ip}. If a web UI tab is open on it, close "
             "it; otherwise reboot the device.")


def pattern_list(pb):
    """Fresh {name: id} -- never the client's 10-minute cache."""
    return {name: pid for pid, name in retry(
        "pattern list", lambda: pb.getPatternList(forceRefresh=True)).items()}


def set_name(pb, name):
    pb.setDeviceName(name)  # fire-and-forget; confirm by reading it back
    for _ in range(5):
        time.sleep(1)
        if retry("read name", pb.getConfigSettings).get("name") == name:
            print(f"Name set: {name}")
            return
    sys.exit(f"Name did not take: device still reports "
             f"{pb.getConfigSettings().get('name')!r}")


def set_config(pb, key, value, setter, label):
    """Setters are fire-and-forget; save to flash, then confirm by reading back."""
    setter(value, saveToFlash=True)
    for _ in range(5):
        time.sleep(1)
        if retry(f"read {label}", pb.getConfigSettings).get(key) == value:
            print(f"{label} set: {value}")
            return
    sys.exit(f"{label} did not take: device reports "
             f"{pb.getConfigSettings().get(key)!r}, wanted {value!r}")


def load_map(map_path, flip, pixels):
    """Read the map, apply --flip, and check it produces one point per pixel.

    Done before touching the device: a map that disagrees with the pixel count
    (e.g. the 1280-point cube map with --pixels 1024) leaves pixels unmapped or
    coordinates unused, and the client won't complain.
    """
    src = open(map_path).read()
    if flip:
        src, n = re.subn(r"var flipVertical\s*=\s*false", "var flipVertical = true", src)
        if n != 1:
            sys.exit(f"--flip: no 'var flipVertical = false' line in {map_path}")
    points = len(MiniRacer().call(src, pixels))
    if points != pixels:
        sys.exit(f"{os.path.relpath(map_path, REPO)} produces {points} points but "
                 f"--pixels is {pixels}. Pick a map for this device with --map.")
    return src


def set_map(pb, src, map_path, flip):
    retry("set map", lambda: pb.setMapFunction(src))
    if (retry("read map", pb.getMapFunction) or "").strip() != src.strip():
        sys.exit("Map upload did not read back correctly.")
    print(f"Map set: {os.path.relpath(map_path, REPO)}" + (" (flipped)" if flip else ""))


def install_patterns(pb):
    existing = pattern_list(pb)
    for f in CUBE_PATTERNS:
        name = f[:-3]
        src = open(os.path.join(REPO, "patterns", f)).read()
        pid = existing.get(name)

        def save():
            pb.compilePattern(src, allow_cache=True)  # fail fast on language errors
            return pb.savePattern(previewImage=PREVIEW_JPEG, sourceCode=src,
                                  name=name, id=pid, allowCache=True)

        retry(name, save)
        print(f"  {'replaced' if pid else 'installed'}: {name}")
        time.sleep(0.5)
    missing = [f[:-3] for f in CUBE_PATTERNS if f[:-3] not in pattern_list(pb)]
    if missing:
        sys.exit(f"Missing after install: {missing}")
    print(f"Patterns installed: {len(CUBE_PATTERNS)}")


def delete_tutorials(pb):
    # deletePattern() doesn't wait for the device, so delete, wait, and
    # re-check until the list is clean.
    for _ in range(3):
        doomed = {n: pid for n, pid in pattern_list(pb).items()
                  if n.startswith(DELETE_PREFIXES)}
        if not doomed:
            print("Tutorial patterns: none remaining")
            return
        for n, pid in doomed.items():
            pb.deletePattern(pid)
            print(f"  deleted: {n}")
            time.sleep(0.5)
        time.sleep(3)
    left = [n for n in pattern_list(pb) if n.startswith(DELETE_PREFIXES)]
    if left:
        sys.exit(f"Could not delete: {left}")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ip", help="device IP address")
    ap.add_argument("name", help='device name to set, e.g. "Lightcube 2 (audio)"')
    ap.add_argument("--pixels", type=int, default=DEFAULT_PIXELS,
                    help=f"number of LEDs (default: {DEFAULT_PIXELS} for a cube)")
    ap.add_argument("--max-brightness", type=int, default=DEFAULT_MAX_BRIGHTNESS,
                    help=f"global brightness limit, percent 0-100 (default: {DEFAULT_MAX_BRIGHTNESS})")
    ap.add_argument("--map", default=os.path.join(REPO, "pixelmaps", "cube-top-last.js"),
                    help="pixel map file (default: pixelmaps/cube-top-last.js, top panel wired last)")
    ap.add_argument("--flip", action="store_true",
                    help="set flipVertical in the map, for a cube whose up/down comes out reversed")
    ap.add_argument("--start", default="Firebox 3D",
                    help="pattern to start when done (default: Firebox 3D)")
    ap.add_argument("--force", action="store_true",
                    help="proceed even if the device already has a different custom name")
    args = ap.parse_args()
    if not 0 <= args.max_brightness <= 100:
        ap.error("--max-brightness must be 0-100")
    if args.pixels <= 0:
        ap.error("--pixels must be positive")
    map_src = load_map(args.map, args.flip, args.pixels)

    pb = connect(args.ip)
    try:
        cfg = retry("read config", pb.getConfigSettings)
        print(f"Connected: {args.ip} -- {cfg.get('name')!r}, "
              f"{cfg.get('pixelCount')} px, max brightness {cfg.get('maxBrightness')}%, "
              f"firmware {cfg.get('ver')}")
        current = cfg.get("name") or ""
        if (current != args.name and not current.startswith(FACTORY_NAME_PREFIX)
                and not args.force):
            sys.exit(f"Device is already named {current!r}. If you really mean to "
                     f"turn it into {args.name!r}, re-run with --force.")

        set_name(pb, args.name)
        # Pixel count before the map: the map function is evaluated for it.
        set_config(pb, "pixelCount", args.pixels, pb.setPixelCount, "Pixel count")
        set_config(pb, "maxBrightness", args.max_brightness, pb.setBrightnessLimit,
                   "Max brightness")
        set_map(pb, map_src, args.map, args.flip)
        install_patterns(pb)
        delete_tutorials(pb)

        pid = pattern_list(pb).get(args.start)
        if pid is None:
            sys.exit(f"Pattern to start not found: {args.start!r}")
        retry("start pattern", lambda: pb.setActivePattern(pid, saveToFlash=True))
        print(f"Running: {args.start}")
        print("Done.")
    finally:
        pb._close()


if __name__ == "__main__":
    main()
