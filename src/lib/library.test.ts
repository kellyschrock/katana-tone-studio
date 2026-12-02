import { describe, expect, it } from 'vitest';
import { blockValues, createBackup } from './backup';
import { Katana } from './device';
import { FakeAmp } from './fake-amp';
import {
  LIBRARY_BLOCKS,
  LIBRARY_KEYS,
  LibraryError,
  loadIntoAmp,
  makePatch,
  parseTsl,
  renamePatch,
  toTsl,
  toTslEntry,
  WRITABLE_KEYS,
  writeToSlot,
} from './library';
import { LEAVES } from './params';

async function setup() {
  const fake = new FakeAmp();
  const amp = await Katana.connect(fake, { sendInterval: 0 });
  const current = blockValues((await createBackup(amp)).values, 'patch');
  return { fake, amp, current };
}

describe('library', () => {
  it('sizes blocks by their address span, as .tsl files do', () => {
    const size = (tsl: string) => LEAVES.get(`patch.${LIBRARY_BLOCKS.find(([t]) => t === tsl)![1]}`)!.size;
    expect(size('COM')).toBe(16);
    expect(size('AMP')).toBe(10);
    expect(size('DELAY(1)')).toBe(17);
    expect(size('FX_DETAIL(4)')).toBe(225); // 0x00-0x160 in 7-bit addresses
  });

  it('round-trips patches through a .tsl file', async () => {
    const { current } = await setup();
    const a = makePatch({ ...current, 'amp.bass': 77, 'delay_red.time': 1234, 'eq1_peq.low_gain': -6 }, 'CRUNCH');
    const b = makePatch(current, 'CLEAN', 'my note');
    const imported = parseTsl(toTsl([a, b], 'set'));
    expect(imported.skipped).toEqual([]);
    expect(imported.patches.map((p) => p.name)).toEqual(['CRUNCH', 'CLEAN']);
    expect(imported.patches[0].values).toEqual(a.values);
    expect(imported.patches[1].memo).toBe('my note');
  });

  it('writes the official file header and uppercase hex blocks', async () => {
    const { current } = await setup();
    const file = JSON.parse(toTsl([makePatch(current, 'AB')], 'x'));
    expect(file).toMatchObject({ name: 'x', formatRev: '0000', device: 'KATANA Gen3' });
    const e = file.data[0][0];
    expect(e.paramSet['PATCH%COM'].slice(0, 3)).toEqual(['41', '42', '20']);
    expect(e.paramSet['PATCH%DELAY(1)'].slice(1, 5)).toEqual(['00', '01', '09', '00']); // 400 ms as nibbles
    expect(Object.keys(e.paramSet)).toHaveLength(80);
  });

  it('keeps a memo that is not plain text unchanged', async () => {
    const { current } = await setup();
    const entry = { ...toTslEntry(makePatch(current, 'M')), memo: { note: 'x', color: 2 } };
    const imported = parseTsl(JSON.stringify({ name: 'n', formatRev: '0000', device: 'KATANA Gen3', data: [[entry]] }));
    expect(JSON.parse(toTsl(imported.patches)).data[0][0].memo).toEqual({ note: 'x', color: 2 });
  });

  it('rejects files for other devices and skips broken patches', async () => {
    const { current } = await setup();
    expect(() => parseTsl('nope')).toThrow(LibraryError);
    expect(() => parseTsl(JSON.stringify({ device: 'KATANA MkII', data: [[]] }))).toThrow(/KATANA MkII/);
    const good = toTslEntry(makePatch(current, 'GOOD'));
    const bad = { memo: '', paramSet: { ...good.paramSet, 'PATCH%AMP': ['FF'] } };
    const r = parseTsl(JSON.stringify({ name: 'x', device: 'KATANA Gen3', data: [[good, bad]] }));
    expect(r.patches.map((p) => p.name)).toEqual(['GOOD']);
    expect(r.skipped[0]).toMatch(/patch 2/);
  });

  it('renames a patch by changing the name stored in it', async () => {
    const { current } = await setup();
    const p = renamePatch(makePatch(current, 'OLD'), 'New name é');
    expect(p.name).toBe('New name');
    expect(p.values['common.name']).toBe('New name        ');
  });

  it('holds every patch block but writes only the writable ones', () => {
    expect(LIBRARY_KEYS).toHaveLength([...LEAVES.values()].filter((l) => l.path.startsWith('patch.')).reduce((n, l) => n + l.params.length, 0));
    expect(WRITABLE_KEYS.length).toBe(LIBRARY_KEYS.length - 6);
    expect(WRITABLE_KEYS.some((k) => k.startsWith('knob_'))).toBe(false);
  });

  it('loads a patch into the current sound', async () => {
    const { fake, amp, current } = await setup();
    const p = makePatch({ ...current, 'amp.bass': 12, 'amp.middle': 34, 'amp.treble': 56 }, 'LOADED');
    await loadIntoAmp(amp, p);
    expect(fake.value('patch.amp.bass')).toBe(12);
    expect(fake.value('patch.common.name')).toBe('LOADED          ');
  });

  it('writes a patch into a stored patch and verifies it', async () => {
    const { fake, amp, current } = await setup();
    const p = makePatch({ ...current, 'reverb_red.time': 50 }, 'TO SLOT');
    await writeToSlot(amp, p, 2);
    expect(fake.value('slot2.common.name')).toBe('TO SLOT         ');
    expect(fake.value('slot2.reverb_red.time')).toBe(50);
  });
});
