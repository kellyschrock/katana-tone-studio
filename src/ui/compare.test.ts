import { describe, expect, it, vi } from 'vitest';
import { FakeAmp } from '../lib/fake-amp';
import { makePatch } from '../lib/library';
import { patchDifferences } from './compare';
import { AmpStore } from './store';

const FAST = { sendInterval: 0 };

describe('compare', () => {
  it('lists only settings that differ, ignoring knob positions', () => {
    const saved = { 'amp.bass': 50, 'ns.sw': 0, 'knob_readonly.booster_knob': 7 };
    const current = { 'amp.bass': 60, 'ns.sw': 0, 'knob_readonly.booster_knob': 9 };
    expect(patchDifferences(current, saved)).toEqual(['amp.bass']);
  });

  it('remembers the slot a sound was loaded from', async () => {
    const fake = new FakeAmp();
    fake.panel('slot1.amp.bass', 22);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 30);
    expect(store.baseline?.label).toMatch(/^A: CH1 /);
    expect(patchDifferences(store.temporarySnapshot(), store.baseline!.values)).toEqual(['amp.bass']);
  });

  it('remembers the library patch a sound was loaded from, offline too', async () => {
    const store = new AmpStore();
    const patch = makePatch({ ...store.temporarySnapshot(), 'amp.bass': 11 }, 'MINE');
    await store.loadLibraryPatch(patch);
    store.set('patch.amp.treble', 5);
    expect(store.baseline?.label).toBe('library patch “MINE”');
    expect(patchDifferences(store.temporarySnapshot(), store.baseline!.values)).toEqual(['amp.treble']);
  });

  it('on connect, the saved version is the selected patch as stored', async () => {
    const fake = new FakeAmp();
    fake.panel('patch.amp.bass', 99);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    expect(store.baseline?.label).toMatch(/^PANEL /);
    expect(patchDifferences(store.temporarySnapshot(), store.baseline!.values)).toEqual(['amp.bass']);
  });

  it('A/B switches the amp to the saved version and back to the edits', async () => {
    const fake = new FakeAmp();
    fake.panel('slot1.amp.bass', 22);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 80); // the edit
    store.set('patch.delay_green.time', 900);
    await store.settled();

    await store.abToggle();
    expect(store.abListening).toBe(true);
    expect(fake.value('patch.amp.bass')).toBe(22); // hearing the saved version
    expect(fake.value('patch.delay_green.time')).toBe(400);
    expect(store.get('patch.amp.bass')).toBe(22); // editor shows it too
    expect(store.dirty).toBe(true); // the edits still exist

    await store.abToggle();
    expect(store.abListening).toBe(false);
    expect(fake.value('patch.amp.bass')).toBe(80); // edits back exactly
    expect(fake.value('patch.delay_green.time')).toBe(900);
    expect(store.dirty).toBe(true);
  });

  it('touching a control while on the saved version brings the edits back, then applies it', async () => {
    const fake = new FakeAmp();
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 80);
    store.set('patch.amp.treble', 70);
    await store.abToggle();
    store.set('patch.amp.bass', 81); // nudge while hearing the saved version
    await vi.waitFor(() => expect(store.abListening).toBe(false));
    await store.settled();
    expect(fake.value('patch.amp.bass')).toBe(81); // the change applied to the edits
    expect(fake.value('patch.amp.treble')).toBe(70); // other edits back
  });

  it('loading a slot while on the saved version goes back to the edits first', async () => {
    const fake = new FakeAmp();
    fake.panel('slot2.amp.bass', 33);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 80);
    await store.abToggle();
    await store.selectSlot(2);
    expect(store.abListening).toBe(false);
    expect(fake.value('patch.amp.bass')).toBe(33);
  });

  it('puts the edits back when disconnecting during A/B', async () => {
    const fake = new FakeAmp();
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 80);
    await store.abToggle();
    await store.disconnect();
    expect(fake.value('patch.amp.bass')).toBe(80);
    expect(store.abListening).toBe(false);
  });

  it('A/B uses the closest slot when there is no remembered saved version', async () => {
    const fake = new FakeAmp();
    for (const slot of [0, 1, 2, 3]) fake.panel(`slot${slot}.amp.bass`, slot * 10 + 5);
    fake.copyPatch('slot2', 'patch');
    fake.panel('patch.sw.booster_sw', 1); // edited before connecting
    fake.panel('setup.common.patch_number', 9); // no stored patch selected
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    expect(store.baseline).toBeNull();
    await store.abToggle();
    expect(store.baseline?.label).toMatch(/^A: CH2 .*\(closest match\)$/);
    expect(fake.value('patch.sw.booster_sw')).toBe(0); // hearing A: CH2 as saved
    await store.abToggle();
    expect(fake.value('patch.sw.booster_sw')).toBe(1);
  });

  it('needs a connection for A/B without a saved version', async () => {
    const store = new AmpStore();
    await expect(store.abToggle()).rejects.toThrow(/no saved version/);
  });

  it('a knob turned on the amp while on the saved version brings the edits back and keeps the knob', async () => {
    const fake = new FakeAmp();
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    await store.selectSlot(1);
    store.set('patch.amp.bass', 80);
    store.set('patch.amp.treble', 70);
    await store.abToggle();
    fake.panel('patch.amp.middle', 12); // someone turns Middle on the amp
    await vi.waitFor(() => expect(store.abListening).toBe(false));
    await store.settled();
    expect(fake.value('patch.amp.bass')).toBe(80); // edits back
    expect(fake.value('patch.amp.treble')).toBe(70);
    expect(fake.value('patch.amp.middle')).toBe(12); // knob change kept
  });
});
