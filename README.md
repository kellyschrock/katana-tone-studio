# Katana Editor

An open-source editor for the BOSS Katana Gen 3 amplifiers (built and tested for the Katana Artist Gen 3). It talks
to the amp over USB MIDI using Roland SysEx, and runs in a browser (Web MIDI) or as an Electron desktop app. It works
on Linux, Windows and macOS.

## What it does

- **Front panel**: amp type and variation, gain, volume, bass, middle, treble, presence, resonance, BLOOM, cabinet
  resonance, contour, and the BOOSTER / MOD / FX / DELAY / REVERB buttons with their GREEN / RED / YELLOW
  variations. The signal chain is shown underneath; click a block to edit it.
- **Effect pages**: every setting of the selected variation of each effect (31 MOD/FX types, 8 delays, 5 reverbs,
  23 boosters), DELAY2, SOLO (level, EQ, solo delay), CONTOUR, PEDAL FX, EQ and EQ2 (parametric or 10-band
  graphic), noise suppressor, send/return, and ASSIGN (expression pedal, footswitch, GA-FC, knob assignments).
- **MENU**: system settings (line out with mic simulation, power amp in, power control, global EQ, USB, GA-FC,
  MIDI).
- **PATCHES**: the amp's nine patches (PANEL, A: CH1-4, B: CH1-4). Click one to select it; **WRITE** names the
  current sound and stores it. Changing channels on the amp is followed by the editor.
- **COMPARE** lists what differs from the saved version, with a revert per setting; **A/B** switches between the
  saved version and your edits.
- **LIBRARY**, **Backup** and **Restore**: see below.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Install dependencies |
| `npm run dev` | Web app with hot reload; open it in Chrome and allow MIDI access |
| `npm run electron:dev` | Electron app with hot reload |
| `npm run electron` | Build, then run the Electron app from `dist/` |
| `npm run dist:linux` | On Linux: build `release/Katana-Editor-<version>-x86_64.AppImage` and `…-amd64.deb` (needs Linux; Windows can't make the AppImage's symlinks) |
| `npm run dist:win` | Build the Windows installer, `release/Katana-Editor-Setup-<version>.exe` (unsigned) |
| `npm test` | Offline tests: protocol, parameter table, device logic and UI state against a simulated amp |
| `npx tsx scripts/probe.ts` | List MIDI ports and ask the amp who it is (read-only) |
| `npm run hw [-- <prefix>]` | Read-only check against a connected amp; optionally print values under a prefix |
| `npx tsx scripts/listen.ts [seconds]` | Log front-panel changes, decoded to parameter names |
| `npx tsx scripts/backup.ts [file]` | Save every setting (system, all nine patches, current sound) to `backups/` |
| `npx tsx scripts/restore.ts <file> --dry-run` | Compare a backup with the amp; change nothing |
| `npx tsx scripts/restore.ts <file> --slot N` | Restore stored patch N (0 = PANEL, 1-4 = A:CH1-4, 5-8 = B:CH1-4); also `--system`, `--current`, `--all` |
| `npx tsx scripts/slot-write-test.ts <file> [N]` | Zero-risk check of WRITE: writes a patch back onto itself and verifies it |
| `npx tsx scripts/write-test.ts` | Write one value of each encoding to the amp, read it back, then restore the original |
| `python -I scripts/gen-params.py <address_map.js> > src/lib/params-data.ts` | Regenerate the parameter table |

The app icon is our own: `build/icon.svg`, rendered to `build/icon.png` with `npx electron scripts/make-icon.mjs`.

Electron test switches: `KATANA_SELFTEST=1` (headless: click Connect, print the result, exit) and
`KATANA_SHOT_DIR=<dir>` (save a screenshot of every page). Both use a throwaway profile.

On Linux distributions that restrict unprivileged user namespaces (e.g. Ubuntu 23.10+), Chromium's sandbox can't
start without a setuid `chrome-sandbox`. `npm run electron` detects this and starts with `--no-sandbox`, printing the
one-time `chown`/`chmod` that keeps the sandbox on. MIDI access needs your user in the `audio` group.

Only one program can use the amp's MIDI port at a time on Windows, so close BOSS Tone Studio and any running scripts
before connecting.

## Installing on Linux

- **.deb** (Debian, Ubuntu, Mint): `sudo apt install ./Katana-Editor-<version>-amd64.deb`. It installs to
  `/opt/Katana Editor` with a menu entry, and sets up Chromium's sandbox helper itself. Remove it with
  `sudo apt remove katana-editor`.
- **AppImage** (any distribution): `chmod +x Katana-Editor-*.AppImage` and run it. It needs FUSE 2
  (`sudo apt install libfuse2t64` on Ubuntu 24.04+, `libfuse2` on older releases); without it, run it with
  `APPIMAGE_EXTRACT_AND_RUN=1`. If it stops with a "SUID sandbox helper" error (distributions that restrict
  unprivileged user namespaces), run it with `--no-sandbox` or use the .deb instead.

Either way your user needs to be in the `audio` group for MIDI access.

## Backups

The editor's **Backup** button saves everything to a file, and every connection takes an automatic snapshot (the
last three are kept in the browser's storage). **Restore** compares a backup with the amp and puts back only the
parts you tick. Each step is verified and stops on the first mismatch. Backup files hold your sounds, so keep copies
somewhere safe; `backups/` is git-ignored.

## Library

The sidebar's LIBRARY keeps patches on your computer. **Save current** stores the sound you're editing, clicking a
patch loads it (asking first if you have unsaved changes), and the ⋯ menu writes a patch into one of the amp's
patches, renames, duplicates, exports or deletes it. **Import** and **Export** use BOSS Tone Studio's `.tsl` format
(device `KATANA Gen3`), so patches move between this editor and the official one. Offline, loading a patch just sets
up the editor, so you can work on sounds without the amp.

## Layout

- `src/lib/protocol.ts`: SysEx framing, addresses, checksums, value encoding (int1, int2, nib2, nib4, ascii16)
- `src/lib/params-data.ts`: the generated parameter table; `src/lib/params.ts`: lookups, paths such as
  `patch.delay_green.time` or `slot3.amp.gain`
- `src/lib/device.ts`: the `Katana` class (connect, read/write, get/set, select/write patches, change events)
- `src/lib/display.ts`: value labels and formats; `describe.ts`: readable setting names for Compare
- `src/lib/backup.ts`, `library.ts` (`.tsl`), `fake-amp.ts` (simulated amp for tests)
- `src/ui/`: the editor (`store.ts` holds the state synced with the amp, `app.ts` the layout)
- `electron/main.ts`: Electron shell that grants MIDI permission to the app's own page only

## Protocol notes

- Roland RQ1 (`0x11`) / DT1 (`0x12`), manufacturer `0x41`, 3-byte model ID `01 05 07`, 4-byte addresses and sizes,
  20 ms between messages. The device ID (normally `0x10`) comes from the identity reply.
- Identity reply: `7E dev 06 02 41 07 05 …`; byte 9 is the model: `05` KATANA-50, `06` KATANA-100, `07` 100/212,
  `08` HEAD, `09` Artist, `0A` 50 EX, `0B` Artist HEAD.
- Editor handshake (`Katana.connect` does it): read the communication level at `7F000000` (must be 1), write `1` to
  `7F000001` (editor mode), then read the revision at `7F000003`. `close()` writes `0` back.
- Memory: SETUP `00000000` (selected patch number), SYSTEM `10000000`, current patch `20000000`, stored patches
  1-10 at `20100000`…`20700000`, `21000000`, `21100000`, `21200000` (patch number 0 = PANEL, 1-8 = A:CH1…B:CH4; the
  10th area is unused), TEMP `30000000` (knob positions, status).
- Select a patch: DT1 `[0, N]` to `7F000100`. The amp reports the new patch number at `00000000`, and also does
  when the channel buttons are used.
- WRITE: DT1 `[0, N]` to `7F000104`, acknowledged with a DT1 for that address; the official editor then sends
  `[1]` to `7F010109` and `[0x40, N]` to `7F01010A`, which is acknowledged too. The editor does the same.
- Each patch has three BOOSTER/REVERB variations and six FX blocks (MOD green/red/yellow, FX green/red/yellow) and
  six DELAY blocks (DELAY and DELAY2). DELAY2 follows the REVERB colour.
- `knob_readonly` blocks in a patch mirror knob positions; they're kept in `.tsl` files but never written.

This is an independent implementation. It contains no code or assets from BOSS/Roland software.
