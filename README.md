# pixelblaze
Pixelblaze animation scripts for LEDs connected with the ElectroMage PixelBlaze or PixelBlaze Pico [processors](https://electromage.com/pixelblaze).  Note these files have a .js extension, however the scripting language is not a full implementation of javascript.  You can find the language reference [here](https://electromage.com/docs/language-reference).

Layout:
* `patterns/` — the patterns
* `pixelmaps/` — pixel maps, one per physical object (paste into the Mapper tab)
* `scripts/` — device setup helpers, e.g. `scripts/setup-cube.py`
* `pattern-sets/` — GiggleFX pattern sets: each folder holds a `.gfxset.json` listing its patterns, with each pattern's `.js` and `.jpg` preview beside it

Prefixes: 
* Motion: uses the accelerometer to alter animations
* Sound: reacts to audio input (must have the audio expansion board for this to work)

## Setting up a light cube

`scripts/setup-cube.py` takes a 5-sided 16x16 LED cube Pixelblaze from factory
state to fully configured in one run.

### One-time: install the toolchain

```sh
python3 -m venv tools/.venv
tools/.venv/bin/pip install pixelblaze-client==1.1.7
```

The venv ignores itself (it writes its own `.gitignore`), so nothing in `tools/` gets committed.

### 1. Find the cube's IP address

IP addresses change, so look it up each time. Pixelblazes listen on port 81:

```sh
for i in $(seq 1 254); do (nc -z -w 1 192.168.68.$i 81 && echo $i) & done; wait
```

A new device shows up in its web UI (`http://<ip>`) as `Pixelblaze_` plus a number.

### 2. Run the script

From the repo root:

```sh
tools/.venv/bin/python scripts/setup-cube.py <ip> "<name>"
```

For example:

```sh
tools/.venv/bin/python scripts/setup-cube.py 192.168.68.113 "Lightcube 2 (audio)"
```

It will, in order:

1. Set the device name, pixel count (1280) and max brightness (50%).
2. Upload the pixel map. The default, `pixelmaps/cube-top-last.js`, is for a
   cube wired through the four sides first and the top panel (face 5) last.
3. Install the cube patterns from `patterns/`.
4. Delete the stock tutorial patterns (`Example...`, `An Intro to...`).
5. Start Firebox 3D and save it as the startup pattern.

It's safe to re-run: patterns are replaced by name, not duplicated.

### 3. Check which way is up

With Firebox 3D running, flames should rise from the bottom of the sides toward
the top panel. If they burn downward, re-run with `--flip`.

### Options

| Option | Default | Use it when |
|---|---|---|
| `--map <file>` | `pixelmaps/cube-top-last.js` | The cube is wired differently, e.g. `pixelmaps/cube.js` for top panel first |
| `--flip` | off | Up and down come out reversed |
| `--pixels <n>` | 1280 | Setting up a device with a different LED count (must match the map) |
| `--max-brightness <0-100>` | 50 | You want a different brightness limit |
| `--start "<pattern>"` | Firebox 3D | You want a different pattern running at the end |
| `--force` | off | Renaming a device that already has a custom name |

The script checks that the map produces exactly one point per pixel before
changing anything, so `--pixels 1024` needs a matching map such as
`--map pixelmaps/cuboid.js`.

### Troubleshooting

- **Refuses with "Device is already named ..."**: the IP belongs to a device
  that's already set up, possibly a different one than you meant. Check the IP;
  add `--force` only if you really mean to rename it.
- **"Could not connect"**: a Pixelblaze only allows a few connections at once.
  Close any web UI tabs open on it, or reboot it (patterns and maps survive).

## Device profiles

`devices.json` describes each kind of GiggleFX light: its pixel count, LED settings, pixel map (with map flags), the patterns to install and which one plays first. The GiggleFX Control app uses it to set up new lights. Adding a new light, such as the sphere, means adding an entry and a map; the app doesn't need to change.

- A field that is missing is left as the controller has it. The Lightbar has no LED settings, for example, because those live on its output expander.
- `verified: true` means the settings were read from a real light of that type. So far that is only the cube (Lightcube 2). Check the others against a real light before relying on them.
- `mapOptions` sets the `var <flag> = …` lines at the top of the map, such as `flipSides` or `flatten` for the Lightbar's 2D patterns.

After editing it, run:

```sh
tools/.venv/bin/python scripts/check-devices.py
```

The script checks that every file exists, that the default pattern is in the list, and that each map, with its options applied, returns exactly `pixelCount` points.
