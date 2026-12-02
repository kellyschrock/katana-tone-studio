/**
 * Restore settings from a backup file. Nothing is restored unless named.
 *
 *   npx tsx scripts/restore.ts <backup.json> --dry-run               show what differs, change nothing
 *   npx tsx scripts/restore.ts <backup.json> --slot 3 [--slot 1 ...] restore stored patches (0 = PANEL, 1-4 = A:CH1-4, 5-8 = B:CH1-4)
 *   npx tsx scripts/restore.ts <backup.json> --system                restore system settings
 *   npx tsx scripts/restore.ts <backup.json> --current               restore the backup's current sound
 *   npx tsx scripts/restore.ts <backup.json> --all                   all of the above
 */

import { readFileSync } from 'node:fs';
import { blockValues, differences, parseBackup, RESTORE_PARTS, restoreBackup, SLOTS, type RestoreTargets } from '../src/lib/backup';
import { Katana } from '../src/lib/device';
import { findLeaves, type Value } from '../src/lib/params';
import { openNodeMidi } from './node-midi';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !/^\d$/.test(a));
if (!file) {
  console.error('usage: restore.ts <backup.json> [--dry-run] [--slot N]... [--system] [--current] [--all]');
  process.exit(2);
}
const backup = parseBackup(readFileSync(file, 'utf8'));
const all = args.includes('--all');
const targets: RestoreTargets = {
  slots: all ? [...SLOTS] : args.flatMap((a, i) => (a === '--slot' ? [Number(args[i + 1])] : [])),
  system: all || args.includes('--system'),
  current: all || args.includes('--current'),
};
const dryRun = args.includes('--dry-run');

async function readBlock(amp: Katana, prefix: string): Promise<Record<string, Value>> {
  const out: Record<string, Value> = {};
  for (const leaf of findLeaves(prefix, true)) {
    for (const [k, v] of Object.entries(await amp.readLeaf(leaf))) out[`${leaf.path.slice(prefix.length + 1)}.${k}`] = v;
  }
  return out;
}

const amp = await Katana.connect(openNodeMidi());
try {
  console.log(`backup from ${backup.created}`);
  for (const { prefix, label } of RESTORE_PARTS) {
    const want = blockValues(backup.values, prefix);
    const diff = differences(await readBlock(amp, prefix), want);
    const name = want['common.name'] !== undefined ? ` "${String(want['common.name']).trimEnd()}"` : '';
    console.log(`  ${label.padEnd(16)}${name.padEnd(20)} ${diff.length ? `${diff.length} settings differ from the amp` : 'same as the amp'}`);
  }
  if (dryRun) {
    console.log('dry run: nothing changed');
  } else if (!targets.slots?.length && !targets.system && !targets.current) {
    console.log('nothing selected to restore (use --slot N, --system, --current or --all)');
  } else {
    const summary = await restoreBackup(amp, backup, targets, (m) => console.log(`  … ${m}`));
    summary.forEach((l) => console.log(l));
    console.log('done');
  }
} catch (e) {
  console.error(`STOPPED: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await amp.close();
}
