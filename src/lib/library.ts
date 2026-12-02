/**
 * Patch library: patches stored on the computer, separate from the amp's
 * nine stored patches.
 *
 * A library patch holds every block of a patch. Files use BOSS Tone Studio's
 * .tsl liveset format, so patches move freely between this editor and the
 * official one:
 *
 *   { name, formatRev: "0000", device: "KATANA Gen3",
 *     data: [[ { memo, paramSet: { "PATCH%<Block>": ["4B", "41", ...] } } ]] }
 *
 * where each block is the raw bytes of that parameter block.
 */

import type { Katana } from './device';
import { applyValues, type Progress } from './backup';
import { LEAVES, type LeafBlock, toRaw, TSL_BLOCKS, type Value } from './params';
import { decodeRaw, encodeRaw, KIND_BYTES, toLinear } from './protocol';
import { fromRaw } from './params';

export const TSL_DEVICE = 'KATANA Gen3';
export const TSL_FORMAT_REV = '0000';
const TSL_PREFIX = 'PATCH%';

/** .tsl block name -> our leaf path under a patch block. */
export const LIBRARY_BLOCKS: readonly [string, string][] = TSL_BLOCKS;

/** Blocks the amp fills in itself (knob positions); kept in files, never written. */
const READ_ONLY_BLOCKS = new Set(['knob_readonly', 'knob_solo_delay_readonly']);

const leafFor = (rel: string): LeafBlock => {
  const leaf = LEAVES.get(`patch.${rel}`);
  if (!leaf) throw new Error(`no block patch.${rel}`);
  return leaf;
};

/** Every parameter key (relative to a patch block) a library patch holds. */
export const LIBRARY_KEYS: string[] = LIBRARY_BLOCKS.flatMap(([, rel]) => leafFor(rel).params.map((p) => `${rel}.${p.key}`));

/** The settings of a library patch that are written to the amp. */
export const WRITABLE_KEYS: string[] = LIBRARY_KEYS.filter((k) => !READ_ONLY_BLOCKS.has(k.slice(0, k.indexOf('.'))));

const writable = (values: Record<string, Value>) => Object.fromEntries(WRITABLE_KEYS.map((k) => [k, values[k]]));

export interface LibraryPatch {
  id: string;
  name: string;
  /** Display values keyed relative to a patch block, e.g. "amp.gain". */
  values: Record<string, Value>;
  created: string;
  modified: string;
  /** Free-text note (stored as the .tsl memo). */
  memo?: string;
  /** A .tsl memo that wasn't plain text (the official editor stores patch info there), kept as found. */
  memoRaw?: unknown;
}

export class LibraryError extends Error {
  override name = 'LibraryError';
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const nameFrom = (values: Record<string, Value>) => String(values['common.name'] ?? '').trimEnd();

/** Make a library patch from a patch block's values (e.g. the amp's current sound). */
export function makePatch(values: Record<string, Value>, name?: string, memo = ''): LibraryPatch {
  const picked: Record<string, Value> = {};
  for (const k of LIBRARY_KEYS) {
    if (!(k in values)) throw new LibraryError(`missing setting ${k}`);
    picked[k] = values[k];
  }
  if (name !== undefined) picked['common.name'] = name.replace(/[^\x20-\x7d]/g, '').slice(0, 16).padEnd(16, ' ');
  const now = new Date().toISOString();
  return { id: newId(), name: nameFrom(picked), values: picked, created: now, modified: now, memo };
}

/** Rename: the name lives in the patch itself, so the amp shows it after loading. */
export function renamePatch(patch: LibraryPatch, name: string): LibraryPatch {
  const clean = name.replace(/[^\x20-\x7d]/g, '').slice(0, 16);
  return { ...patch, name: clean.trimEnd(), values: { ...patch.values, 'common.name': clean.padEnd(16, ' ') }, modified: new Date().toISOString() };
}

// ------------------------------------------------------------- .tsl files

const hex2 = (b: number) => b.toString(16).toUpperCase().padStart(2, '0');

export function toTslEntry(patch: LibraryPatch): { memo: unknown; paramSet: Record<string, string[]> } {
  const paramSet: Record<string, string[]> = {};
  for (const [tsl, rel] of LIBRARY_BLOCKS) {
    const leaf = leafFor(rel);
    const bytes = new Array<number>(leaf.size).fill(0);
    for (const p of leaf.params) {
      const v = patch.values[`${rel}.${p.key}`];
      encodeRaw(toRaw(p, v), p.kind).forEach((b, i) => (bytes[toLinear(p.offset) + i] = b));
    }
    paramSet[TSL_PREFIX + tsl] = bytes.map(hex2);
  }
  return { memo: patch.memoRaw !== undefined && !patch.memo ? patch.memoRaw : (patch.memo ?? ''), paramSet };
}

/** Build a .tsl file (JSON text) holding `patches`. */
export function toTsl(patches: LibraryPatch[], name = 'library'): string {
  return JSON.stringify({ name, formatRev: TSL_FORMAT_REV, device: TSL_DEVICE, data: [patches.map(toTslEntry), []] });
}

export interface TslImport {
  name: string;
  patches: LibraryPatch[];
  /** Patches that couldn't be read, with the reason. */
  skipped: string[];
}

/** Read a .tsl file. Throws LibraryError if it isn't one for this amp. */
export function parseTsl(text: string): TslImport {
  let data: { name?: unknown; device?: unknown; data?: unknown };
  try {
    data = JSON.parse(text);
  } catch {
    throw new LibraryError('This file is not valid JSON.');
  }
  if (!data || !Array.isArray(data.data)) throw new LibraryError('This is not a BOSS Tone Studio (.tsl) file.');
  if (data.device !== TSL_DEVICE) throw new LibraryError(`This .tsl file is for “${String(data.device)}”, not the ${TSL_DEVICE}.`);
  const out: TslImport = { name: String(data.name ?? ''), patches: [], skipped: [] };
  const entries = (data.data as unknown[]).flatMap((group) => (Array.isArray(group) ? group : []));
  entries.forEach((entry, i) => {
    try {
      const e = entry as { memo?: unknown; paramSet?: Record<string, unknown> };
      if (!e?.paramSet) throw new Error('no settings');
      const values: Record<string, Value> = {};
      for (const [tsl, rel] of LIBRARY_BLOCKS) {
        const leaf = leafFor(rel);
        const raw = e.paramSet[TSL_PREFIX + tsl];
        if (!Array.isArray(raw) || raw.length < leaf.size) throw new Error(`block ${tsl} missing or short`);
        const bytes = raw.map((h) => {
          const b = parseInt(String(h), 16);
          if (!(b >= 0 && b <= 0x7f)) throw new Error(`bad byte ${String(h)} in ${tsl}`);
          return b;
        });
        for (const p of leaf.params) {
          const start = toLinear(p.offset);
          const v = fromRaw(p, decodeRaw(bytes.slice(start, start + KIND_BYTES[p.kind]), p.kind));
          toRaw(p, v); // range check
          values[`${rel}.${p.key}`] = v;
        }
      }
      const memo = typeof e.memo === 'string' ? e.memo : '';
      const patch = makePatch(values, undefined, memo);
      if (e.memo !== undefined && typeof e.memo !== 'string') patch.memoRaw = e.memo;
      out.patches.push(patch);
    } catch (err) {
      out.skipped.push(`patch ${i + 1}: ${(err as Error).message}`);
    }
  });
  return out;
}

// ------------------------------------------------------------- amp

/** Load a library patch into the amp's current sound (verified). */
export async function loadIntoAmp(amp: Katana, patch: LibraryPatch, progress: Progress = () => {}): Promise<void> {
  await applyValues(amp, 'patch', writable(patch.values), `Loading “${patch.name}”`, progress);
}

/** Load a library patch and store it as patch number `slot` (verified). */
export async function writeToSlot(amp: Katana, patch: LibraryPatch, slot: number, progress: Progress = () => {}): Promise<void> {
  await loadIntoAmp(amp, patch, progress);
  progress(`Writing to patch ${slot}`);
  await amp.writePatch(slot);
  const slotNow: Record<string, Value> = {};
  for (const [, rel] of LIBRARY_BLOCKS) {
    if (READ_ONLY_BLOCKS.has(rel)) continue;
    const leaf = LEAVES.get(`slot${slot}.${rel}`)!;
    for (const [k, v] of Object.entries(await amp.readLeaf(leaf))) slotNow[`${rel}.${k}`] = v;
  }
  const bad = WRITABLE_KEYS.filter((k) => slotNow[k] !== patch.values[k]);
  if (bad.length) throw new LibraryError(`Slot ${slot} doesn't match after writing (${bad.slice(0, 5).join(', ')}).`);
}
