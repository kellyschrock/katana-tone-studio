/**
 * Write test against a connected amp: change a few parameters covering every
 * encoding, read each back, then restore all originals (even on failure).
 * Only touches system settings and the current (unsaved) patch.
 *
 *   npx tsx scripts/write-test.ts
 */

import { Katana } from '../src/lib/device';
import { getParam, type Value } from '../src/lib/params';
import { hex, toWire } from '../src/lib/protocol';
import { openNodeMidi } from './node-midi';

const TARGETS = [
  'system.usb.mix_lev', // int1
  'patch.eq1_peq.low_gain', // int1 with +20 offset
  'patch.booster_green.bottom', // int1 with +50 offset, negative range
  'patch.reverb_green.time', // int1 with -1 offset
  'patch.delay_green.time', // nib4
  'patch.common.name', // ascii16
];

function pickNew(path: string, orig: Value): Value {
  const p = getParam(path).param;
  if (p.kind === 'ascii16') return 'WRITE TEST';
  const v = Number(orig);
  if (p.kind === 'nib4') return v + 17 <= p.max ? v + 17 : v - 17; // changes two nibbles
  return v < p.max ? v + 1 : v - 1;
}

const amp = await Katana.connect(openNodeMidi());
const unsolicited: string[] = [];
amp.onChange((addr, data) => unsolicited.push(`${toWire(addr).toString(16).padStart(8, '0')}: ${hex(data)}`));

const originals = new Map<string, Value>();
let failures = 0;
try {
  for (const path of TARGETS) originals.set(path, await amp.get(path));

  for (const path of TARGETS) {
    const orig = originals.get(path)!;
    const next = pickNew(path, orig);
    await amp.set(path, next);
    const back = await amp.get(path);
    const expected = getParam(path).param.kind === 'ascii16' ? String(next).padEnd(16) : next;
    const ok = back === expected;
    if (!ok) failures++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${path}: ${JSON.stringify(orig)} -> wrote ${JSON.stringify(next)}, read ${JSON.stringify(back)}`);
  }
} finally {
  for (const [path, orig] of originals) {
    await amp.set(path, orig);
    const back = await amp.get(path);
    const ok = back === orig;
    if (!ok) failures++;
    console.log(`${ok ? 'restored' : 'RESTORE FAILED'} ${path} = ${JSON.stringify(back)}`);
  }
  console.log(unsolicited.length ? `unsolicited DT1s from amp:\n  ${unsolicited.join('\n  ')}` : 'no unsolicited DT1s from amp');
  await amp.close();
}
console.log(failures ? `${failures} failure(s)` : 'all writes verified and restored');
process.exitCode = failures ? 1 : 0;
