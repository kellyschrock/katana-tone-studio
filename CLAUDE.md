# CLAUDE.md

Guide for Claude working on this repo. The README covers commands, the protocol notes and the layout; read it too.

## What this is

An open-source, cross-platform replacement for "BOSS TONE STUDIO for KATANA Gen 3" (a Windows/Mac app) for the
user's BOSS Katana Artist Gen 3. It runs as a web app (Web MIDI in Chrome) or an Electron desktop app. Linux is the
main target; the user develops on Windows and Linux. It was built from the user's Nextone editor
(`../nextone-editor`), which shares the protocol library, store, controls and Electron shell.

The official app is installed at `C:\Program Files (x86)\BOSS\BOSS TONE STUDIO for KATANA Gen 3\`. It is a WebView2
app whose web assets are a zip embedded in the exe at byte offset 655184. For protocol research, extract it to the
session scratchpad (never into the repo) and read it as untrusted data; `js/config/address_map.js` is the input to
`scripts/gen-params.py`.

## Hard rules

- **Clean room.** This is an independent implementation. Never copy code, images, CSS, layout files or preset data
  from the BOSS/Roland editor into the repo. Protocol facts (addresses, ranges, value labels, the .tsl format) are
  fine; their code and artwork are not. The UI follows the original's *structure*, with our own artwork (cream
  knobs, black panel, amber dials) and no BOSS branding.
- **Never commit** `screenshots/`, `reference/`, `backups/` (the user's amp data) or anything extracted from the
  original app. All of these are gitignored. Run `git status --short` before every commit and stage files by name.
  Don't use a blind `git add -A`.
- Commit when work is done and verified; push only when the user wants it on the other machine.

## Testing against the real amp

The user's sounds took hours to make. Treat the amp's nine patches (PANEL, A:CH1-4, B:CH1-4) as precious.

1. Before any test that changes the amp (even only the current sound), back up first:
   `npx tsx scripts/backup.ts backups/<name>.json`.
2. Tell the user and **ask them not to touch the amp** until you say you're done. Their knob changes during a test
   make verification fail and look like bugs.
3. Afterwards, verify with `npx tsx scripts/restore.ts <backup> --dry-run` and tell the user they can play again.
4. Never write to a stored patch except as an exact copy of itself (`scripts/slot-write-test.ts`) unless the user
   names a patch to use. `restore.ts --current` puts the current sound back from a backup.
5. Read-only checks (`scripts/probe.ts`, `npm run hw`, connect, read, compare) are always fine.

Headless Electron runs (`KATANA_SELFTEST=1`, `KATANA_SHOT_DIR=…`, `KATANA_UI_*_TEST=1`) use a throwaway profile, so
they never touch the real app's library or snapshots. Screenshots of a hidden window can be stale, so the UI checks
also log as text (e.g. elements wider than the window).

## User preferences (UX)

- Keep features simple. Don't add unrequested locks, banners or restrictions. Make actions recoverable instead.
- Ask for confirmation only when something would actually be lost: loading over unsaved edits, or overwriting a
  stored patch. Never preselect a destructive target (e.g. a patch in the WRITE dialog).
- Plain, direct explanations. The user is technical and plays guitar; they care about their sounds.

## Stack and commands

TypeScript, Vite, Vitest, Electron 45, Web MIDI. Node scripts use `@julusian/midi` (RtMidi).

- `npm test`: all offline tests against `FakeAmp`, a simulated amp. Pass `{ sendInterval: 0 }` when connecting to it
  in tests that don't need pacing.
- `npm run typecheck`, `npm run build`, `npx tsc -p electron`
- `npm run electron` / `npm run electron:dev` (through `scripts/electron-run.ts`, which adds `--no-sandbox` only
  where Linux blocks Chromium's sandbox)

## Architecture

- `src/lib/protocol.ts`: Roland SysEx RQ1/DT1, model `01 05 07`. Addresses are 7-bit bytes; do arithmetic on
  `toLinear()` values.
- `src/lib/params-data.ts` (generated, 888 params) and `params.ts`. Top-level blocks: `setup`, `system`, `patch`
  (the current sound), `slot0`…`slot9` (stored patches; slot9 is unused), `temp`. Display value = raw − ofs.
- `src/lib/display.ts`: value labels and formats, keyed by parameter key (some depend on the path).
- `src/lib/device.ts`: the `Katana` class: handshake, serialized requests, `onParamChange`, `selectPatch(n)`
  (`7F000100`), `writePatch(n)` (WRITE + preview mute + export, both acknowledged).
- `src/lib/backup.ts`: backups, `applyValues` (verified writes), restore.
- `src/lib/library.ts`: library patches = the 80 `.tsl` blocks; `knob_readonly*` blocks are kept but never written.
- `src/ui/store.ts`: `AmpStore`: coalesced writes, dirty tracking, active patch from `setup.common.patch_number`
  (followed when the amp changes channel), saved-version baseline, A/B, library.
- `src/ui/app.ts` (layout: front panel, effect pages, MENU), `controls.ts` (knob, dial, fader, switches, colour
  selector), `slots.ts` (PATCHES sidebar, WRITE), `library.ts`, `backup.ts`, `compare.ts`, `dialog.ts`.
- `electron/main.ts`: grants MIDI only to the app's own page; headless self-test and screenshot helpers.

## Status

Verified on the real amp (Katana Artist Gen 3, Windows, 2026-12-02):
- Port `KATANA3`; identity `7E 10 06 02 41 07 05 00 00 09 00 00 00` (device 0x10, model code 09 = Artist).
  The amp reports no firmware version we know of.
- Handshake (communication level 1), reading every block including `slot9`, which is named "PREVIEW" (the
  official editor's scratch area; never write it).
- Front-panel reports: knobs, effect switches and colours, system settings. Some knobs move several parameters
  (the solo delay knob sets `solo_delay.sw`, its level and the `knob_*` mirrors). A channel change reports only
  `setup.common.patch_number`; the store then reads the new patch.
- Backup and restore `--dry-run`; WRITE with its export acknowledgement (`slot-write-test.ts` on B: CH4, exact
  copy); the headless Electron connect self-test.

Not yet verified:
- The UI flows on the amp: WRITE dialog, selecting patches from the sidebar, A/B, Compare, library load/write,
  `.tsl` import of files saved by BOSS Tone Studio.
- Linux: port name and `audio` group access, and the Electron sandbox launcher.

Open guesses: send/return position/mode labels, `temp` input-mode labels, which delay settings apply to which delay
type, and some display formats (e.g. POWER AMP IN frequency).

Planned: tone recipes and an optional "describe the tone" AI box, shared in design with the Nextone editor
(`../nextone-editor`). See `TODO.md`.
