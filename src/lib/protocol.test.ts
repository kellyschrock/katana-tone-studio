import { describe, expect, it } from 'vitest';
import { getParam, iterLeafBlocks, PARAMS, fromRaw, toRaw, TSL_BLOCKS, LEAVES } from './params';
import {
  buildDt1,
  buildRq1,
  decodeRaw,
  encodeRaw,
  isKatanaGen3,
  KIND_BYTES,
  parseDt1,
  parseIdentityReply,
  ProtocolError,
  toLinear,
  toWire,
} from './protocol';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const wireOf = (path: string) => toWire(getParam(path).addr);

describe('addresses', () => {
  it('round-trips wire <-> linear', () => {
    for (const w of [0x00000000, 0x20000000, 0x20100000, 0x20001c7f, 0x7f7f7f7f]) expect(toWire(toLinear(w))).toBe(w);
  });

  it('computes known absolute addresses', () => {
    expect(wireOf('patch.common.name')).toBe(0x20000000);
    expect(wireOf('patch.amp.gain')).toBe(0x20000600);
    expect(wireOf('patch.amp.type')).toBe(0x20000607);
    expect(wireOf('patch.booster_red.drive')).toBe(0x20000c01);
    expect(wireOf('patch.fx_green.type')).toBe(0x20001600);
    expect(wireOf('patch.mod_yellow_detail.harmonist_bb2')).toBe(0x20002100); // crosses a 7-bit byte
    expect(wireOf('patch.delay2_green.time')).toBe(0x20002e01);
    expect(wireOf('slot0.common.name')).toBe(0x20100000);
    expect(wireOf('slot8.common.name')).toBe(0x21100000);
    expect(wireOf('patch.assign_gafcexppdl2_detail_1.booster')).toBe(0x20010000);
    expect(wireOf('system.midi_pc.ch4b')).toBe(0x10002808);
    expect(wireOf('setup.common.patch_number')).toBe(0x00000000);
  });
});

describe('messages', () => {
  it('frames RQ1 and DT1 with the three-byte model id', () => {
    expect(buildRq1(0x10, toLinear(0x20000000), 16)).toEqual([0x41, 0x10, 0x01, 0x05, 0x07, 0x11, 0x20, 0, 0, 0, 0, 0, 0, 0x10, 0x50]);
    expect(buildDt1(0x10, toLinear(0x7f000001), [1])).toEqual([0x41, 0x10, 0x01, 0x05, 0x07, 0x12, 0x7f, 0, 0, 1, 1, 0x7f]);
  });

  it('parses a DT1 name reply', () => {
    const msg = buildDt1(0x10, toLinear(0x20000000), ascii('KATANA          '));
    const { addr, data } = parseDt1(msg, 0x10);
    expect(toWire(addr)).toBe(0x20000000);
    expect(decodeRaw(data, 'ascii16')).toBe('KATANA          ');
  });

  it('rejects a bad checksum and other models', () => {
    const msg = buildDt1(0x10, 0, [1]);
    expect(() => parseDt1([...msg.slice(0, -1), (msg[msg.length - 1] + 1) & 0x7f])).toThrow(ProtocolError);
    expect(() => parseDt1([0x41, 0x10, 0, 0, 0, 0x57, 0x12, 0, 0, 0, 0, 1, 0x7f])).toThrow(ProtocolError);
  });

  it('rejects 8-bit data', () => {
    expect(() => buildDt1(0, 0, [0x80])).toThrow(RangeError);
  });

  it('parses the identity reply and recognises the Artist', () => {
    const id = parseIdentityReply([0x7e, 0x10, 0x06, 0x02, 0x41, 0x07, 0x05, 0, 0, 0x09, 0, 0, 0])!;
    expect(id.deviceId).toBe(0x10);
    expect(id.modelCode).toBe(0x09);
    expect(isKatanaGen3(id)).toBe(true);
    expect(isKatanaGen3({ ...id, family: [0x57, 0x03] })).toBe(false);
  });
});

describe('values', () => {
  it('encodes two-byte and nibble values', () => {
    expect(encodeRaw(400, 'int2')).toEqual([0x03, 0x10]);
    expect(decodeRaw([0x03, 0x10], 'int2')).toBe(400);
    expect(encodeRaw(400, 'nib4')).toEqual([0x0, 0x1, 0x9, 0x0]);
    expect(decodeRaw([0x0, 0x7, 0xd, 0x0], 'nib4')).toBe(2000);
    expect(encodeRaw(9, 'nib2')).toEqual([0, 9]);
    expect(decodeRaw([1, 2], 'nib2')).toBe(0x12);
  });

  it('applies display offsets and ranges', () => {
    const p = getParam('patch.booster_green.bottom').param;
    expect(toRaw(p, 0)).toBe(50);
    expect(toRaw(p, -50)).toBe(0);
    expect(fromRaw(p, 100)).toBe(50);
    expect(() => toRaw(p, 51)).toThrow(RangeError);
    expect(toRaw(getParam('patch.reverb_green.time').param, 1)).toBe(0); // shown 1..100, stored 0..99
  });

  it('pads and validates patch names', () => {
    const p = getParam('patch.common.name').param;
    expect(toRaw(p, 'CRUNCH')).toBe('CRUNCH          ');
    expect(() => toRaw(p, 'x'.repeat(17))).toThrow(RangeError);
  });
});

describe('table', () => {
  it('has no overlaps, sane ranges and unique paths', () => {
    let count = 0;
    for (const leaf of iterLeafBlocks()) {
      const used = new Set<number>();
      for (const p of leaf.params) {
        count++;
        const start = toLinear(p.offset);
        for (let i = start; i < start + KIND_BYTES[p.kind]; i++) {
          expect(used.has(i), `overlap in ${leaf.path}.${p.key}`).toBe(false);
          used.add(i);
        }
        if (p.kind !== 'ascii16') {
          const init = Number(p.init);
          expect(init >= p.min && init <= p.max, `${leaf.path}.${p.key} init`).toBe(true);
          expect(p.min + p.ofs).toBeGreaterThanOrEqual(0);
          const limit = { int1: 128, int2: 16384, nib2: 256, nib4: 65536, ascii16: 0 }[p.kind];
          expect(p.max + p.ofs).toBeLessThan(limit);
        }
      }
    }
    expect(PARAMS.size).toBe(count);
  });

  it('has the expected size', () => {
    const patch = [...LEAVES.values()].filter((l) => l.path.startsWith('patch.')).reduce((n, l) => n + l.params.length, 0);
    const system = [...LEAVES.values()].filter((l) => l.path.startsWith('system.')).reduce((n, l) => n + l.params.length, 0);
    // setup (1) + system + 10 stored patches and the current one + temp (7)
    expect(PARAMS.size).toBe(1 + system + 11 * patch + 7);
  });

  it('names every patch block for .tsl files', () => {
    const blocks = [...LEAVES.keys()].filter((k) => k.startsWith('patch.')).map((k) => k.slice(6));
    expect(TSL_BLOCKS.map(([, k]) => k).sort()).toEqual(blocks.sort());
    expect(TSL_BLOCKS[0]).toEqual(['COM', 'common']);
  });
});
