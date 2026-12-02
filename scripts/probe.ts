/** List MIDI ports and send one identity request (read-only, no editor mode). */

import midi from '@julusian/midi';
import { hex, IDENTITY_REQUEST, parseIdentityReply } from '../src/lib/protocol';
import { openNodeMidi } from './node-midi';

const i = new midi.Input();
const o = new midi.Output();
console.log('inputs: ', Array.from({ length: i.getPortCount() }, (_, n) => i.getPortName(n)));
console.log('outputs:', Array.from({ length: o.getPortCount() }, (_, n) => o.getPortName(n)));

const t = openNodeMidi(process.argv[2]);
t.onSysex((d) => {
  console.log('reply:', hex(d));
  console.log(parseIdentityReply(d));
});
t.sendSysex([...IDENTITY_REQUEST]);
setTimeout(() => {
  t.close();
  process.exit(0);
}, 1500);
