import { describe, expect, it, vi } from 'vitest';
import { FakeAmp } from '../lib/fake-amp';
import { makePatch } from '../lib/library';
import { AmpStore, slotNamePath } from './store';

/** The fake amp doesn't need the real amp's 20 ms message pacing. */
const FAST = { sendInterval: 0 };

const connected = async () => {
  const fake = new FakeAmp();
  const store = new AmpStore();
  await store.connect(async () => fake, FAST);
  return { fake, store };
};

describe('AmpStore', () => {
  it('works offline from default values', () => {
    const store = new AmpStore();
    expect(store.status.state).toBe('offline');
    expect(store.get('patch.delay_green.time')).toBe(400);
    store.set('patch.delay_green.time', 500);
    expect(store.get('patch.delay_green.time')).toBe(500);
  });

  it('loads the amp settings on connect', async () => {
    const fake = new FakeAmp();
    fake.panel('patch.amp.bass', 77);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    expect(store.status.state).toBe('connected');
    expect(store.get('patch.amp.bass')).toBe(77);
  });

  it('notifies watchers immediately and on change', async () => {
    const { store } = await connected();
    const seen: unknown[] = [];
    store.watch('patch.eq1_peq.low_gain', (v) => seen.push(v));
    store.set('patch.eq1_peq.low_gain', -3);
    expect(seen).toEqual([0, -3]);
  });

  it('writes changes to the amp', async () => {
    const { fake, store } = await connected();
    store.set('patch.eq1_peq.low_gain', -3);
    await store.settled();
    expect(fake.value('patch.eq1_peq.low_gain')).toBe(-3);
  });

  it('sends only the latest value during a fast drag', async () => {
    const { fake, store } = await connected();
    const before = fake.sent.length;
    for (let v = 1; v <= 50; v++) store.set('patch.amp.treble', v);
    await store.settled();
    expect(fake.value('patch.amp.treble')).toBe(50);
    expect(fake.sent.length - before).toBeLessThan(5);
  });

  it('applies front-panel changes from the amp', async () => {
    const { fake, store } = await connected();
    fake.panel('patch.amp.middle', 12);
    expect(store.get('patch.amp.middle')).toBe(12);
  });

  it('ignores amp reports for a parameter the user just moved', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      const { fake, store } = await connected();
      store.set('patch.amp.middle', 80);
      fake.panel('patch.amp.middle', 10); // stale echo
      expect(store.get('patch.amp.middle')).toBe(80);
      vi.advanceTimersByTime(1000);
      await store.settled();
      fake.panel('patch.amp.middle', 10); // real change later on
      expect(store.get('patch.amp.middle')).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports connection errors and stays usable offline', async () => {
    const store = new AmpStore();
    await expect(store.connect(async () => new FakeAmp(0x10, 3), FAST)).rejects.toThrow();
    expect(store.status.state).toBe('error');
    store.set('patch.ns.sw', 1);
    expect(store.get('patch.ns.sw')).toBe(1);
  });

  it('leaves editor mode on disconnect', async () => {
    const { fake, store } = await connected();
    await store.disconnect();
    expect(fake.editorMode).toBe(false);
    expect(store.status.state).toBe('offline');
  });

  it('loads the patch names on connect', async () => {
    const fake = new FakeAmp();
    fake.copyPatch('patch', 'slot1');
    const store = new AmpStore();
    store.set(slotNamePath(1), 'stale');
    await store.connect(async () => fake, FAST);
    expect(store.get(slotNamePath(1))).toBe(fake.value('slot1.common.name'));
  });

  it('saves the current patch into a slot with a new name', async () => {
    const { fake, store } = await connected();
    store.set('patch.amp.bass', 91);
    await store.writeToSlot(2, 'MY CRUNCH');
    expect(fake.value('slot2.common.name')).toBe('MY CRUNCH       ');
    expect(fake.value('slot2.amp.bass')).toBe(91);
    expect(store.get(slotNamePath(2))).toBe('MY CRUNCH       ');
    expect(store.activeSlot).toBe(2);
  });

  it('loads a slot into the patch being edited', async () => {
    const { fake, store } = await connected();
    store.set('patch.amp.bass', 12);
    await store.writeToSlot(1, 'SLOT ONE');
    store.set('patch.amp.bass', 99);
    store.set('patch.common.name', 'SCRATCH');
    await store.settled();
    await store.selectSlot(1);
    expect(store.get('patch.amp.bass')).toBe(12);
    expect(store.get('patch.common.name')).toBe('SLOT ONE        ');
    expect(fake.value('setup.common.patch_number')).toBe(1);
  });

  it('needs a connection for slot operations', async () => {
    const store = new AmpStore();
    await expect(store.writeToSlot(1, 'X')).rejects.toThrow(/Connect/);
    await expect(store.selectSlot(1)).rejects.toThrow(/Connect/);
  });

  it('tracks unsaved changes to the current sound', async () => {
    const { store } = await connected();
    expect(store.dirty).toBe(false);
    store.set('system.usb.mix_lev', 3); // system settings aren't part of the sound
    expect(store.dirty).toBe(false);
    store.set('patch.amp.bass', 70);
    expect(store.dirty).toBe(true);
    await store.writeToSlot(2, 'KEEP');
    expect(store.dirty).toBe(false);
  });

  it('counts front-panel changes as unsaved, but not its own loads', async () => {
    const { fake, store } = await connected();
    const patch = makePatch({ ...(await store.currentPatchValues()), 'amp.bass': 11 }, 'LIB');
    await store.loadLibraryPatch(patch);
    expect(store.dirty).toBe(false);
    fake.panel('patch.amp.middle', 22);
    expect(store.dirty).toBe(true);
  });

  it('loads a library patch into the amp and the editor', async () => {
    const { fake, store } = await connected();
    const patch = makePatch({ ...(await store.currentPatchValues()), 'amp.bass': 11 }, 'LIB');
    await store.loadLibraryPatch(patch);
    expect(fake.value('patch.amp.bass')).toBe(11);
    expect(store.get('patch.amp.bass')).toBe(11);
    expect(store.get('patch.common.name')).toBe('LIB             ');
  });

  it('loads a library patch offline, into the editor only', async () => {
    const store = new AmpStore();
    const patch = makePatch({ ...(await store.currentPatchValues()), 'amp.bass': 11 }, 'OFFLINE');
    await store.loadLibraryPatch(patch);
    expect(store.get('patch.amp.bass')).toBe(11);
  });

  it('writes a library patch into a slot', async () => {
    const { fake, store } = await connected();
    const patch = makePatch({ ...(await store.currentPatchValues()), 'amp.bass': 11 }, 'SLOTTED');
    await store.writeLibraryPatch(patch, 3);
    expect(fake.value('slot3.common.name')).toBe('SLOTTED         ');
    expect(store.get(slotNamePath(3))).toBe('SLOTTED         ');
    expect(store.activeSlot).toBe(3);
  });

  it('on connect, takes the selected patch from the amp and checks it for changes', async () => {
    const fake = new FakeAmp();
    for (const slot of [0, 1, 2, 3]) fake.panel(`slot${slot}.amp.bass`, slot * 10 + 5); // make patches distinct
    fake.copyPatch('slot2', 'patch');
    fake.panel('setup.common.patch_number', 2);
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    expect(store.activeSlot).toBe(2);
    expect(store.dirty).toBe(false);
  });

  it('on connect, treats a sound that differs from the selected patch as unsaved', async () => {
    const fake = new FakeAmp();
    fake.panel('patch.amp.bass', 99); // knob turned before connecting
    const store = new AmpStore();
    await store.connect(async () => fake, FAST);
    expect(store.activeSlot).toBe(0);
    expect(store.dirty).toBe(true);
  });

  it('follows a patch change made on the amp (channel buttons)', async () => {
    const { fake, store } = await connected();
    fake.panel('slot3.amp.bass', 33);
    fake.copyPatch('slot3', 'patch');
    fake.panel('setup.common.patch_number', 3);
    await vi.waitFor(() => expect(store.get('patch.amp.bass')).toBe(33), { timeout: 2000 });
    expect(store.activeSlot).toBe(3);
    expect(store.dirty).toBe(false);
  });

  it('does not count knob position reports as unsaved changes', async () => {
    const { fake, store } = await connected();
    fake.panel('patch.knob_readonly.booster_knob', 70);
    expect(store.dirty).toBe(false);
  });
});
