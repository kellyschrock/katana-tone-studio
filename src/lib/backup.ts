/**
 * Backups of the amp's settings and restoring them.
 *
 * A backup holds the system settings, the nine stored patches (slot0 =
 * PANEL, slot1-4 = A:CH1-4, slot5-8 = B:CH1-4), the selected patch number
 * and the current patch. Restoring a stored patch goes through the current
 * patch, the only way the amp accepts a whole patch:
 *
 *   1. remember the current patch
 *   2. write the backup's values into the current patch, verify them
 *   3. WRITE the current patch into the slot, verify the slot
 *   4. put the remembered current patch back, verify it
 *
 * Every step verifies before moving on and stops on the first mismatch.
 */

import type { Katana } from './device';
import { PATCH_NAMES } from './display';
import { findLeaves, PARAMS, toRaw, type Value } from './params';
import { hex } from './protocol';

export const BACKUP_FORMAT = 'katana-editor-backup';
/** Parameters in one patch. */
export const PATCH_PARAMS = findLeaves('patch').reduce((n, l) => n + l.params.length, 0);
/** Stored patches by number: 0 = PANEL, 1-4 = A:CH1-4, 5-8 = B:CH1-4. */
export const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
/** The blocks a backup holds. */
export const BACKUP_PREFIXES = ['setup', 'system', ...SLOTS.map((n) => `slot${n}`), 'patch'];

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  created: string;
  identity?: { deviceId: number; family: string; revision: string; model?: string } | null;
  values: Record<string, Value>;
}

/** What to restore. Slots are patch numbers 0-8 (0 = PANEL). */
export interface RestoreTargets {
  slots?: number[];
  system?: boolean;
  /** Restore the backup's current (unsaved) patch. Otherwise the amp's current patch is kept. */
  current?: boolean;
}

export type Progress = (message: string) => void;

export class RestoreError extends Error {
  override name = 'RestoreError';
}

export const slotBlock = (slot: number) => `slot${slot}`;
export const slotLabel = (slot: number) => PATCH_NAMES[slot] ?? `patch ${slot}`;

/** Read every readable parameter from the amp. */
export async function createBackup(amp: Katana, progress: Progress = () => {}): Promise<Backup> {
  const values: Record<string, Value> = {};
  const leaves = BACKUP_PREFIXES.flatMap((p) => findLeaves(p, true));
  for (const [i, leaf] of leaves.entries()) {
    if (i % 10 === 0) progress(`Reading ${Math.round((100 * i) / leaves.length)}%`);
    for (const [k, v] of Object.entries(await amp.readLeaf(leaf))) values[`${leaf.path}.${k}`] = v;
  }
  const id = amp.identity;
  return {
    format: BACKUP_FORMAT,
    version: 1,
    created: new Date().toISOString(),
    identity: id && { deviceId: id.deviceId, family: hex(id.family), revision: hex(id.revision), model: amp.model },
    values,
  };
}

/** Parse and validate a backup file. Throws RestoreError with a readable reason. */
export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RestoreError('This file is not valid JSON.');
  }
  const b = data as Partial<Backup>;
  if (!b || b.format !== BACKUP_FORMAT) throw new RestoreError('This is not a Katana editor backup file.');
  if (b.version !== 1) throw new RestoreError(`Unsupported backup version ${String(b.version)}.`);
  if (!b.values || typeof b.values !== 'object') throw new RestoreError('The backup has no settings in it.');
  for (const [path, v] of Object.entries(b.values)) {
    const ref = PARAMS.get(path);
    if (!ref) throw new RestoreError(`Unknown setting in backup: ${path}`);
    try {
      toRaw(ref.param, v); // range check on the display value
    } catch {
      throw new RestoreError(`Setting out of range in backup: ${path} = ${JSON.stringify(v)}`);
    }
  }
  return b as Backup;
}

/** The values of one block (e.g. "slot2"), keyed relative to the block ("common.name"). */
export function blockValues(values: Record<string, Value>, prefix: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [k, v] of Object.entries(values)) if (k.startsWith(prefix + '.')) out[k.slice(prefix.length + 1)] = v;
  return out;
}

/** Keys where two value maps differ. */
export function differences(a: Record<string, Value>, b: Record<string, Value>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
}

/** Does the backup hold a complete copy of this patch block? */
export function hasCompletePatch(backup: Backup, prefix: string): boolean {
  return Object.keys(blockValues(backup.values, prefix)).length === PATCH_PARAMS;
}

export async function readBlock(amp: Katana, prefix: string): Promise<Record<string, Value>> {
  const out: Record<string, Value> = {};
  for (const leaf of findLeaves(prefix, true)) {
    for (const [k, v] of Object.entries(await amp.readLeaf(leaf))) out[`${leaf.path.slice(prefix.length + 1)}.${k}`] = v;
  }
  return out;
}

/**
 * Make the amp's block match `target`, writing only what differs, then
 * verify. Leaf blocks with several changes are sent as one message (much
 * faster); some writes make the amp update linked parameters, so this
 * repeats (later passes setting by setting) until everything matches.
 * Returns how many settings it had to change.
 */
export async function applyValues(amp: Katana, prefix: string, target: Record<string, Value>, what: string, progress: Progress = () => {}): Promise<number> {
  const keys = Object.keys(target);
  let changed = 0;
  for (let pass = 0; pass < 3; pass++) {
    const now = await readBlock(amp, prefix);
    const toWrite = keys.filter((k) => now[k] !== target[k]);
    if (!toWrite.length) return changed;
    if (pass === 0) changed = toWrite.length;
    const done = new Set<string>();
    if (pass === 0) {
      for (const leaf of findLeaves(prefix, true)) {
        const rel = leaf.path.slice(prefix.length + 1);
        const leafKeys = leaf.params.map((p) => `${rel}.${p.key}`);
        const diffs = leafKeys.filter((k) => toWrite.includes(k));
        if (diffs.length < 3 || !leafKeys.every((k) => k in target)) continue;
        progress(`${what}: ${rel}`);
        await amp.writeLeaf(leaf, Object.fromEntries(leaf.params.map((p) => [p.key, target[`${rel}.${p.key}`]])));
        diffs.forEach((k) => done.add(k));
      }
    }
    for (const k of toWrite) if (!done.has(k)) await amp.set(`${prefix}.${k}`, target[k]);
  }
  const check = differences(pick(await readBlock(amp, prefix), keys), target);
  if (check.length) throw new RestoreError(`${what}: ${check.length} settings did not take (${check.slice(0, 5).join(', ')}).`);
  return changed;
}

const pick = (o: Record<string, Value>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/**
 * Restore the chosen parts of a backup. Resolves with a summary line per
 * part; throws RestoreError on the first verification failure (after trying
 * to put the current patch back).
 */
export async function restoreBackup(amp: Katana, backup: Backup, targets: RestoreTargets, progress: Progress = () => {}): Promise<string[]> {
  const summary: string[] = [];
  const slots = [...new Set(targets.slots ?? [])].sort();
  for (const slot of slots) {
    if (!(slot >= 0 && slot <= 8)) throw new RestoreError(`Patch ${slot} doesn't exist.`);
    if (!hasCompletePatch(backup, slotBlock(slot))) throw new RestoreError(`The backup doesn't have a complete copy of ${slotLabel(slot)}.`);
  }
  if (targets.current && !hasCompletePatch(backup, 'patch')) throw new RestoreError("The backup doesn't have the current sound.");

  if (targets.system) {
    progress('Restoring system settings');
    const n = await applyValues(amp, 'system', blockValues(backup.values, 'system'), 'System settings');
    summary.push(`System settings: ${n ? `${n} changed` : 'already matched'}`);
  }

  if (slots.length || targets.current) {
    progress('Remembering the current sound');
    const current = await readBlock(amp, 'patch');
    let failure: unknown = null;
    try {
      for (const slot of slots) {
        const label = slotLabel(slot);
        const want = blockValues(backup.values, slotBlock(slot));
        if (!differences(await readBlock(amp, slotBlock(slot)), want).length) {
          summary.push(`${label}: already matched the backup`);
          continue;
        }
        progress(`Restoring ${label}: loading the backup's settings`);
        await applyValues(amp, 'patch', want, `Restoring ${label}`);
        progress(`Restoring ${label}: writing`);
        await amp.writePatch(slot);
        const after = differences(await readBlock(amp, slotBlock(slot)), want);
        if (after.length) throw new RestoreError(`${label} doesn't match the backup after writing (${after.slice(0, 5).join(', ')}).`);
        summary.push(`${label}: restored “${String(want['common.name']).trimEnd()}”`);
      }
    } catch (e) {
      failure = e;
    }
    // Put back either the backup's current sound or the one the amp had.
    const finalCurrent = targets.current ? blockValues(backup.values, 'patch') : current;
    progress(targets.current ? 'Restoring the current sound' : 'Putting the current sound back');
    const n = await applyValues(amp, 'patch', finalCurrent, 'Current sound');
    if (targets.current) summary.push(`Current sound: ${n ? 'restored' : 'already matched'}`);
    if (failure) throw failure;
  }
  return summary;
}

/** Short description of a backup for lists: date and slot names. */
export function describeBackup(backup: Backup): { created: Date; slotNames: string[]; currentName: string } {
  const name = (p: string) => String(backup.values[p] ?? '').trimEnd();
  return {
    created: new Date(backup.created),
    slotNames: SLOTS.map((s) => name(`${slotBlock(s)}.common.name`)),
    currentName: name('patch.common.name'),
  };
}

export interface RestorePart {
  id: string;
  prefix: string;
  label: string;
  slot?: number;
}

export const RESTORE_PARTS: readonly RestorePart[] = [
  { id: 'system', prefix: 'system', label: 'System settings' },
  ...SLOTS.map((n) => ({ id: `slot${n}`, prefix: slotBlock(n), label: slotLabel(n), slot: n })),
  { id: 'current', prefix: 'patch', label: 'Current sound' },
];

export interface PartComparison {
  id: string;
  label: string;
  slot?: number;
  /** Patch name in the backup and on the amp (patch parts only). */
  backupName?: string;
  ampName?: string;
  /** Settings that differ between the backup and the amp; -1 if the backup lacks this part. */
  differing: number;
}

/** Compare each restorable part of a backup with the amp. Read-only. */
export async function compareWithAmp(amp: Katana, backup: Backup): Promise<PartComparison[]> {
  const out: PartComparison[] = [];
  for (const part of RESTORE_PARTS) {
    const want = blockValues(backup.values, part.prefix);
    const isPatch = part.prefix !== 'system';
    const complete = isPatch ? Object.keys(want).length === PATCH_PARAMS : Object.keys(want).length > 0;
    const now = await readBlock(amp, part.prefix);
    out.push({
      id: part.id,
      label: part.label,
      slot: part.slot,
      backupName: isPatch ? String(want['common.name'] ?? '').trimEnd() : undefined,
      ampName: isPatch ? String(now['common.name'] ?? '').trimEnd() : undefined,
      differing: complete ? differences(pick(now, Object.keys(want)), want).length : -1,
    });
  }
  return out;
}
