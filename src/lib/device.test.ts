import { describe, expect, it } from 'vitest';
import { DeviceError, Katana } from './device';
import { FakeAmp } from './fake-amp';
import { getParam } from './params';
import { buildDt1, isDt1, parseDt1, toWire } from './protocol';

describe('Katana', () => {
  it('identifies the amp and uses its device id', async () => {
    const fake = new FakeAmp(0x10);
    const amp = await Katana.connect(fake);
    expect(amp.deviceId).toBe(0x10);
    expect(amp.model).toBe('KATANA Artist Gen 3');
    expect(await amp.get('system.usb.input_level')).toBe(0);
    expect(fake.sent[1][1]).toBe(0x10);
  });

  it('refuses a device that is not a Katana Gen 3', async () => {
    const fake = new FakeAmp();
    fake.modelCode = 0x42;
    await expect(Katana.connect(fake)).rejects.toThrow(DeviceError);
  });

  it('reads display values with offsets applied', async () => {
    const amp = await Katana.connect(new FakeAmp());
    expect(await amp.get('patch.common.name')).toBe('KATANA          ');
    expect(await amp.get('patch.booster_green.bottom')).toBe(10);
    expect(await amp.get('patch.delay_green.time')).toBe(400);
    expect(await amp.get('patch.reverb_green.time')).toBe(30);
  });

  it('writes and reads back, including nibble values', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    await amp.set('patch.delay_green.time', 1234);
    await amp.set('system.global_peq_1.low_gain', -7);
    expect(await amp.get('patch.delay_green.time')).toBe(1234);
    expect(await amp.get('system.global_peq_1.low_gain')).toBe(-7);
    expect(fake.mem.get(getParam('system.global_peq_1.low_gain').addr)).toBe(13);
    const a = getParam('patch.delay_green.time').addr;
    expect([0, 1, 2, 3].map((i) => fake.mem.get(a + i))).toEqual([0x0, 0x4, 0xd, 0x2]);
  });

  it('rejects out-of-range values without sending', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    const before = fake.sent.length;
    await expect(amp.set('system.usb.input_level', 21)).rejects.toThrow(RangeError);
    expect(fake.sent.length).toBe(before);
  });

  it('assembles replies split over several DT1s', async () => {
    const fake = new FakeAmp();
    fake.chunk = 5;
    const amp = await Katana.connect(fake);
    const all = await amp.dump('patch.reverb_red');
    expect(all['patch.reverb_red.spring_color']).toBe(100);
    expect(all['patch.reverb_red.pre_delay']).toBe(10);
    expect(Object.keys(all)).toHaveLength(10);
  });

  it('runs concurrent requests one at a time', async () => {
    const amp = await Katana.connect(new FakeAmp());
    const [a, b, c] = await Promise.all([amp.get('system.usb.input_level'), amp.get('system.midi_pc.ch3a'), amp.get('patch.ns.release')]);
    expect([a, b, c]).toEqual([0, 2, 50]);
  });

  it('times out when the amp does not answer, then keeps working', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake, { timeout: 50 });
    const emit = fake.emit.bind(fake);
    fake.emit = () => {};
    await expect(amp.get('system.usb.input_level')).rejects.toThrow(/timeout/);
    fake.emit = emit;
    expect(await amp.get('system.usb.input_level')).toBe(0);
  });

  it('reports unsolicited changes from the amp', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    const seen: [number, number[]][] = [];
    amp.onChange((addr, data) => seen.push([addr, data]));
    const addr = getParam('patch.amp.bass').addr;
    fake.emit(buildDt1(fake.deviceId, addr, [99]));
    expect(seen).toEqual([[addr, [99]]]);
    expect(isDt1(buildDt1(0, 0, [0])) && parseDt1(buildDt1(0, 0, [0])).data).toEqual([0]);
  });

  it('enters editor mode on connect and leaves it on close', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    expect(amp.communication).toEqual({ level: 1, revision: 0 });
    expect(fake.editorMode).toBe(true);
    await amp.close();
    expect(fake.editorMode).toBe(false);
    await amp.close(); // second close is a no-op
  });

  it('can connect without editor mode', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake, { editorMode: false });
    expect(amp.communication).toBeNull();
    expect(fake.editorMode).toBe(false);
  });

  it('refuses an unsupported communication level', async () => {
    const fake = new FakeAmp(0x10, 2);
    await expect(Katana.connect(fake)).rejects.toThrow(/communication level 2/);
    expect(fake.editorMode).toBe(false);
  });

  it('decodes front-panel changes into parameter values', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    const seen: [string, unknown][] = [];
    amp.onParamChange((path, value) => seen.push([path, value]));
    fake.panel('patch.amp.bass', 73);
    fake.panel('patch.booster_green.tone', -4); // stored with +50 offset
    fake.panel('patch.delay_green.time', 1500); // four nibbles in one DT1
    fake.panel('patch.color.booster_color', 2);
    expect(seen).toEqual([
      ['patch.amp.bass', 73],
      ['patch.booster_green.tone', -4],
      ['patch.delay_green.time', 1500],
      ['patch.color.booster_color', 2],
    ]);
  });

  it('does not report replies to its own reads as changes', async () => {
    const fake = new FakeAmp();
    fake.chunk = 3;
    const amp = await Katana.connect(fake);
    const seen: number[] = [];
    amp.onChange((addr) => seen.push(addr));
    await amp.dump('patch.common');
    await amp.get('system.usb.input_level');
    expect(seen).toEqual([]);
  });

  it('writes the current patch, then exports, waiting for both acknowledgements', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    await amp.set('patch.common.name', 'SAVED');
    await amp.writePatch(3);
    expect(fake.value('slot3.common.name')).toBe('SAVED           ');
    const tail = fake.sent.slice(-3).map((m) => toWire(parseDt1(m).addr));
    expect(tail).toEqual([0x7f000104, 0x7f010109, 0x7f01010a]);
    expect(parseDt1(fake.sent[fake.sent.length - 1]).data).toEqual([0x40, 3]);
    await expect(amp.writePatch(9)).rejects.toThrow(RangeError);
  });

  it('selects a patch', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake);
    await amp.set('slot5.amp.gain', 77);
    await amp.selectPatch(5);
    expect(await amp.get('patch.amp.gain')).toBe(77);
    expect(await amp.get('setup.common.patch_number')).toBe(5);
    const select = fake.sent.find((m) => isDt1(m) && toWire(parseDt1(m).addr) === 0x7f000100);
    expect(select && parseDt1(select).data).toEqual([0, 5]);
  });

  it('times out if the amp never acknowledges a write', async () => {
    const fake = new FakeAmp();
    const amp = await Katana.connect(fake, { timeout: 50 });
    fake.emit = () => {}; // amp goes silent
    await expect(amp.writePatch(1)).rejects.toThrow(/acknowledgement/);
  });
});
