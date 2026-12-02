/**
 * Read every setting from the amp (system, the nine stored patches and the
 * current patch) and save it to a JSON file. Read-only.
 *
 *   npx tsx scripts/backup.ts [file]      default: backups/katana-<timestamp>.json
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createBackup, describeBackup, slotLabel } from '../src/lib/backup';
import { Katana } from '../src/lib/device';
import { openNodeMidi } from './node-midi';

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const file = process.argv[2] ?? path.join('backups', `katana-${stamp}.json`);

const amp = await Katana.connect(openNodeMidi());
try {
  const backup = await createBackup(amp, (m) => process.stdout.write(`\r${m}   `));
  process.stdout.write('\n');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(backup, null, 1) + '\n');
  const d = describeBackup(backup);
  console.log(`saved ${Object.keys(backup.values).length} values to ${file}`);
  console.log(`current sound: ${JSON.stringify(d.currentName)}`);
  d.slotNames.forEach((n, i) => console.log(`${slotLabel(i).padEnd(7)} ${JSON.stringify(n)}`));
} finally {
  await amp.close();
}
