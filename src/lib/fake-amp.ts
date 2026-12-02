/**
 * In-memory stand-in for the amp, for tests and offline development. It
 * answers identity requests, the editor handshake, RQ1 and DT1 the way the
 * real amp does.
 */

import type { MidiTransport } from './device';
import { fromRaw, getParam, iterLeafBlocks, toRaw, type Value } from './params';
import { buildDt1, CMD_DT1, CMD_RQ1, decodeRaw, encodeRaw, fromSevenBitBytes, isDt1, isRq1, KIND_BYTES, MODEL_ID, toLinear } from './protocol';

export class FakeAmp implements MidiTransport {
  readonly mem = new Map<number, number>();
  readonly sent: number[][] = [];
  /** Split replies into chunks of this many data bytes. */
  chunk = Infinity;
  private listeners = new Set<(d: number[]) => void>();
  private writeOnly: [number, number][] = [];

  static readonly LEVEL = toLinear(0x7f000000);
  static readonly MODE = toLinear(0x7f000001);
  static readonly REVISION = toLinear(0x7f000003);
  static readonly PATCH_WRITE = toLinear(0x7f000104);
  static readonly EXPORT = toLinear(0x7f01010a);
  static readonly PATCH_NUMBER = toLinear(0x00000000);
  static readonly PATCH_SELECT = toLinear(0x7f000100);
  /** Model code in the identity reply: 0x09 = KATANA Artist Gen 3. */
  modelCode = 0x09;

  constructor(readonly deviceId = 0x10, commLevel = 1) {
    this.mem.set(FakeAmp.LEVEL, commLevel);
    this.mem.set(FakeAmp.MODE, 0);
    this.mem.set(FakeAmp.REVISION, 0);
    for (const leaf of iterLeafBlocks()) {
      if (!leaf.readable) {
        this.writeOnly.push([leaf.addr, leaf.addr + leaf.size]);
        continue;
      }
      for (const p of leaf.params) {
        const bytes = encodeRaw(toRaw(p, p.init), p.kind);
        bytes.forEach((b, i) => this.mem.set(leaf.addr + toLinear(p.offset) + i, b));
      }
    }
  }

  sendSysex(data: readonly number[]) {
    const d = [...data];
    this.sent.push(d);
    queueMicrotask(() => this.handle(d));
  }

  onSysex(cb: (d: number[]) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close() {}

  emit(d: number[]) {
    for (const cb of [...this.listeners]) cb(d);
  }

  get editorMode() {
    return this.mem.get(FakeAmp.MODE) === 1;
  }

  /** Someone turns a knob: update memory, and report it if editor mode is on. */
  panel(path: string, value: number) {
    const ref = getParam(path);
    const bytes = encodeRaw(toRaw(ref.param, value), ref.param.kind);
    bytes.forEach((b, i) => this.mem.set(ref.addr + i, b));
    if (this.editorMode) this.emit(buildDt1(this.deviceId, ref.addr, bytes));
  }

  /** Current display value of `path` in the fake amp's memory. */
  value(path: string): Value {
    const ref = getParam(path);
    const bytes = Array.from({ length: KIND_BYTES[ref.param.kind] }, (_, i) => this.mem.get(ref.addr + i) ?? 0);
    return fromRaw(ref.param, decodeRaw(bytes, ref.param.kind));
  }

  private handle(d: number[]) {
    if (d[0] === 0x7e && d[2] === 0x06 && d[3] === 0x01) {
      this.emit([0x7e, this.deviceId, 0x06, 0x02, 0x41, 0x07, 0x05, 0, 0, this.modelCode, 0, 0, 0]);
      return;
    }
    if (d[1] !== this.deviceId || !(isRq1(d) || isDt1(d))) return;
    const at = 3 + MODEL_ID.length; // first address byte
    const addr = fromSevenBitBytes(d.slice(at, at + 4));
    if (d[at - 1] === CMD_RQ1) {
      const size = fromSevenBitBytes(d.slice(at + 4, at + 8));
      if (this.writeOnly.some(([a, b]) => addr >= a && addr < b)) return; // silence, like the real amp
      if (addr === FakeAmp.REVISION && !this.editorMode) return; // only answers in editor mode
      for (let off = 0; off < size; off += this.chunk) {
        const n = Math.min(this.chunk, size - off);
        const bytes = Array.from({ length: n }, (_, i) => this.mem.get(addr + off + i) ?? 0);
        this.emit(buildDt1(this.deviceId, addr + off, bytes));
      }
    } else if (d[at - 1] === CMD_DT1) {
      const data = d.slice(at + 4, -1);
      if (addr === FakeAmp.PATCH_WRITE) {
        // Store the current patch as patch number data[1], then acknowledge.
        this.copyPatch('patch', `slot${data[1]}`);
        this.emit(buildDt1(this.deviceId, addr, data));
        return;
      }
      if (addr === FakeAmp.PATCH_SELECT) {
        // Select patch data[1]: load it into the current patch and report the new patch number.
        const n = data[1];
        this.copyPatch(`slot${n}`, 'patch');
        const nib = [(n >> 4) & 0x0f, n & 0x0f];
        nib.forEach((b, i) => this.mem.set(FakeAmp.PATCH_NUMBER + i, b));
        if (this.editorMode) this.emit(buildDt1(this.deviceId, FakeAmp.PATCH_NUMBER, nib));
        return;
      }
      if (addr === FakeAmp.EXPORT) {
        this.emit(buildDt1(this.deviceId, addr, data));
        return;
      }
      data.forEach((b, i) => this.mem.set(addr + i, b));
      if (addr === FakeAmp.PATCH_NUMBER && data.length === 2) {
        // Selecting a patch loads it into the current patch.
        this.copyPatch(`slot${((data[0] & 0x0f) << 4) | (data[1] & 0x0f)}`, 'patch');
      }
    }
  }

  /** Copy every patch parameter byte from one patch block to another (e.g. patch -> slot2). */
  copyPatch(from: string, to: string) {
    for (const leaf of iterLeafBlocks()) {
      if (!leaf.path.startsWith(from + '.')) continue;
      const dest = getParam(`${to}${leaf.path.slice(from.length)}.${leaf.params[0].key}`).addr - toLinear(leaf.params[0].offset);
      for (let i = 0; i < leaf.size; i++) {
        const b = this.mem.get(leaf.addr + i);
        if (b !== undefined) this.mem.set(dest + i, b);
      }
    }
  }
}
