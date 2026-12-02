import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, blockValues, createBackup, differences, PATCH_PARAMS, parseBackup, restoreBackup, RestoreError } from './backup';
import { Katana } from './device';
import { FakeAmp } from './fake-amp';
import { getParam, PARAMS } from './params';
import { isDt1, splitMessage, toLinear } from './protocol';

const PATCH_WRITE = toLinear(0x7f000104);

async function setup() {
  const fake = new FakeAmp();
  const amp = await Katana.connect(fake, { sendInterval: 0 }); // the fake doesn't need the 20 ms pacing
  return { fake, amp };
}

/** Count WRITE commands the editor sent. */
const writes = (fake: FakeAmp) => fake.sent.filter((d) => isDt1(d) && splitMessage(d).addr === PATCH_WRITE).length;

describe('backup', () => {
  it('round-trips through JSON', async () => {
    const { amp } = await setup();
    const b = await createBackup(amp);
    const system = [...PARAMS.keys()].filter((k) => k.startsWith('system.')).length;
    expect(Object.keys(b.values)).toHaveLength(1 + system + 10 * PATCH_PARAMS); // setup, system, 9 stored + current
    expect(b.identity?.model).toBe('KATANA Artist Gen 3');
    expect(parseBackup(JSON.stringify(b)).values).toEqual(b.values);
  });

  it('rejects files that are not valid backups', () => {
    expect(() => parseBackup('not json')).toThrow(RestoreError);
    expect(() => parseBackup('{"format":"other"}')).toThrow(/not a Katana editor backup/);
    const base = { format: BACKUP_FORMAT, version: 1, created: '', values: {} };
    expect(() => parseBackup(JSON.stringify({ ...base, values: { 'nope.x': 1 } }))).toThrow(/Unknown setting/);
    expect(() => parseBackup(JSON.stringify({ ...base, values: { 'system.usb.input_level': 99 } }))).toThrow(/out of range/);
  });

  it('restores a changed patch and keeps the current sound', async () => {
    const { fake, amp } = await setup();
    fake.panel('slot3.amp.bass', 33);
    const backup = await createBackup(amp);
    // Later the patch gets overwritten, and the user is editing something else.
    fake.panel('slot3.amp.bass', 99);
    fake.panel('slot3.delay_green.time', 1500);
    fake.panel('patch.amp.treble', 7);
    const summary = await restoreBackup(amp, backup, { slots: [3] });
    expect(summary).toEqual(['A: CH3: restored “KATANA”']);
    expect(fake.value('slot3.amp.bass')).toBe(33);
    expect(fake.value('slot3.delay_green.time')).toBe(400);
    expect(fake.value('patch.amp.treble')).toBe(7); // current sound kept
  });

  it('skips patches that already match without writing', async () => {
    const { fake, amp } = await setup();
    const backup = await createBackup(amp);
    const summary = await restoreBackup(amp, backup, { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8] });
    expect(summary.every((l) => l.endsWith('already matched the backup'))).toBe(true);
    expect(writes(fake)).toBe(0);
  });

  it('restores system settings and the current sound when asked', async () => {
    const { fake, amp } = await setup();
    const backup = await createBackup(amp);
    fake.panel('system.usb.input_level', 5);
    fake.panel('patch.amp.treble', 7);
    await restoreBackup(amp, backup, { system: true, current: true });
    expect(fake.value('system.usb.input_level')).toBe(0);
    expect(fake.value('patch.amp.treble')).toBe(50);
  });

  it('stops when the amp does not take a setting, and still puts the current sound back', async () => {
    const { fake, amp } = await setup();
    fake.panel('slot2.amp.bass', 20);
    const backup = await createBackup(amp);
    fake.panel('slot2.amp.bass', 80);
    fake.panel('patch.amp.treble', 7);
    // The amp ignores single writes to the current bass and block writes covering it.
    const stuck = getParam('patch.amp.bass').addr;
    const send = fake.sendSysex.bind(fake);
    fake.sendSysex = (d) => {
      if (isDt1(d)) {
        const { addr, rest } = splitMessage(d);
        if (addr <= stuck && stuck < addr + rest.length) return;
      }
      send(d);
    };
    await expect(restoreBackup(amp, backup, { slots: [2] })).rejects.toThrow(/did not take/);
    expect(writes(fake)).toBe(0); // never wrote the patch
    expect(fake.value('slot2.amp.bass')).toBe(80); // stored patch untouched
    expect(fake.value('patch.amp.treble')).toBe(7); // current sound back
  });

  it('refuses backups without a complete patch', async () => {
    const { amp } = await setup();
    const backup = await createBackup(amp);
    const partial = { ...backup, values: Object.fromEntries(Object.entries(backup.values).filter(([k]) => !k.startsWith('slot4.'))) };
    await expect(restoreBackup(amp, partial, { slots: [4] })).rejects.toThrow(/complete copy of A: CH4/);
  });

  it('compares blocks', () => {
    expect(differences({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual(['b']);
    expect(blockValues({ 'x.a': 1, 'y.b': 2 }, 'x')).toEqual({ a: 1 });
  });
});
