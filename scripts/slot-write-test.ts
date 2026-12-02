/**
 * Zero-risk check of PATCH_WRITE on a real amp:
 *
 *   1. Check the stored patch on the amp still matches the backup file.
 *   2. Remember the current sound and the selected patch number.
 *   3. Select the patch and check the current patch is an exact copy of it.
 *      Abort without writing if anything differs.
 *   4. WRITE the current patch back into the same patch (an identical copy).
 *   5. Check the stored patch still matches the backup, value for value.
 *   6. Select the original patch number again and put the remembered current
 *      sound back with ordinary parameter writes.
 *
 *   npx tsx scripts/slot-write-test.ts <backup.json> [patch number 0-8, default 8 = B:CH4]
 */

import { readFileSync } from 'node:fs';
import { Katana } from '../src/lib/device';
import { PATCH_PARAMS, slotLabel } from '../src/lib/backup';
import { findLeaves, type Value } from '../src/lib/params';
import { openNodeMidi } from './node-midi';

const backupFile = process.argv[2];
const slot = Number(process.argv[3] ?? 8);
if (!backupFile || !(slot >= 0 && slot <= 8)) {
  console.error('usage: slot-write-test.ts <backup.json> [patch number 0-8]');
  process.exit(2);
}
const block = `slot${slot}`;
const label = slotLabel(slot);
const backup: Record<string, Value> = JSON.parse(readFileSync(backupFile, 'utf8')).values;

async function readBlock(amp: Katana, prefix: string): Promise<Record<string, Value>> {
  const out: Record<string, Value> = {};
  for (const leaf of findLeaves(prefix, true)) {
    for (const [k, v] of Object.entries(await amp.readLeaf(leaf))) out[`${leaf.path.slice(prefix.length + 1)}.${k}`] = v;
  }
  return out;
}

/** Keys (relative to the block) where `a` and `b` differ. */
const differences = (a: Record<string, Value>, b: Record<string, Value>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);

const fromBackup = (prefix: string) =>
  Object.fromEntries(Object.entries(backup).filter(([k]) => k.startsWith(prefix + '.')).map(([k, v]) => [k.slice(prefix.length + 1), v]));

const amp = await Katana.connect(openNodeMidi());
let failed = false;
const step = (n: number, text: string) => console.log(`${n}. ${text}`);
let savedTemporary: Record<string, Value> | null = null;
let savedNumber: number | null = null;
try {
  // 1
  const slotBefore = await readBlock(amp, block);
  const expected = fromBackup(block);
  const d1 = differences(slotBefore, expected);
  if (Object.keys(expected).length !== PATCH_PARAMS || d1.length) {
    throw new Error(`${label} doesn't match the backup (${d1.length} differences: ${d1.slice(0, 5).join(', ')}); not writing`);
  }
  step(1, `${label} "${String(slotBefore['common.name']).trimEnd()}" matches the backup (${PATCH_PARAMS} values)`);

  // 2
  savedNumber = Number(await amp.get('setup.common.patch_number'));
  savedTemporary = await readBlock(amp, 'patch');
  step(2, `remembered the current sound "${String(savedTemporary['common.name']).trimEnd()}" (patch ${slotLabel(savedNumber)})`);

  // 3
  await amp.selectPatch(slot);
  await new Promise((r) => setTimeout(r, 500));
  const loaded = await readBlock(amp, 'patch');
  const d3 = differences(loaded, slotBefore).filter((k) => !k.startsWith('knob_'));
  if (d3.length) {
    throw new Error(`after selecting, the current patch differs from ${label} in ${d3.length} values (${d3.slice(0, 5).join(', ')}); not writing`);
  }
  step(3, `selected ${label}; the current patch is an exact copy of it`);

  // 4
  await amp.writePatch(slot);
  step(4, `WRITE to ${label} acknowledged by the amp (and the export after it)`);

  // 5
  const slotAfter = await readBlock(amp, block);
  const d5 = differences(slotAfter, expected);
  if (d5.length) throw new Error(`${label} changed after the write in ${d5.length} values: ${d5.slice(0, 8).join(', ')}`);
  step(5, `${label} still matches the backup, all ${PATCH_PARAMS} values`);
} catch (e) {
  failed = true;
  console.error(`STOPPED: ${(e as Error).message}`);
} finally {
  // 6: put the current sound back if we changed it
  if (savedTemporary) {
    if (savedNumber !== null && savedNumber !== slot) {
      await amp.selectPatch(savedNumber);
      await new Promise((r) => setTimeout(r, 500));
    }
    const writable = (k: string) => !k.startsWith('knob_');
    const now = await readBlock(amp, 'patch');
    const toFix = differences(now, savedTemporary).filter(writable);
    for (const k of toFix) await amp.set(`patch.${k}`, savedTemporary[k]);
    const check = differences(await readBlock(amp, 'patch'), savedTemporary).filter(writable);
    if (check.length) {
      failed = true;
      console.error(`6. RESTORE INCOMPLETE: ${check.length} values differ: ${check.slice(0, 8).join(', ')}`);
    } else {
      step(6, `current sound restored (${toFix.length} values put back, all verified)`);
    }
  }
  await amp.close();
}
console.log(failed ? 'FAILED' : 'PASSED');
process.exitCode = failed ? 1 : 0;
