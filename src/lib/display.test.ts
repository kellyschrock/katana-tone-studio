import { describe, expect, it } from 'vitest';
import { displayFor, formatValue } from './display';
import { PARAMS } from './params';

const f = (path: string, v: number) => displayFor(path).format(v);
const p = (path: string, t: string) => displayFor(path).parse(t);

describe('display', () => {
  it('formats EQ gains', () => {
    expect(f('patch.eq1_peq.low_gain', -4)).toBe('-4 dB');
    expect(f('patch.eq1_peq.low_gain', 3)).toBe('+3 dB');
    expect(f('patch.eq2_ge10.1khz', 5)).toBe('+2.5 dB');
    expect(f('patch.eq2_ge10.1khz', -24)).toBe('-12.0 dB');
    expect(f('patch.solo_eq.mid_gain', 3)).toBe('+1.5 dB');
    expect(f('patch.mod_green_detail.geq_1khz', 3)).toBe('+3 dB'); // the FX graphic EQ is whole dB
    expect(f('system.usb.input_level', 0)).toBe('0 dB');
  });

  it('formats frequency, Q and cut lists', () => {
    expect(f('patch.eq1_peq.lowmid_freq', 18)).toBe('1.25kHz');
    expect(f('patch.eq1_peq.lowmid_q', 0)).toBe('0.5');
    expect(f('patch.eq1_peq.low_cut', 0)).toBe('FLAT');
    expect(f('patch.eq1_peq.high_cut', 14)).toBe('FLAT');
    expect(f('patch.solo_eq.mid_freq', 0)).toBe('20.0Hz');
    expect(f('patch.fx_red_detail.flanger_low_cut', 1)).toBe('55Hz');
  });

  it('formats amp and effects', () => {
    expect(f('patch.amp.type', 2)).toBe('PUSHED');
    expect(f('patch.booster_green.type', 9)).toBe('BLUES DRIVE');
    expect(f('patch.mod_green.type', 23)).toBe('CHORUS');
    expect(f('patch.delay2_red.type', 7)).toBe('SDE-3000');
    expect(f('patch.reverb_green.type', 3)).toBe('SPRING');
    expect(f('patch.reverb_green.time', 30)).toBe('3.0 s');
    expect(f('patch.delay_green.time', 528)).toBe('528 ms');
    expect(f('patch.booster_green.bottom', 10)).toBe('+10');
    expect(f('patch.contour_2.type', 0)).toBe('1');
    expect(f('patch.mod_green_detail.phaser_step_rate', -1)).toBe('OFF');
    expect(f('patch.mod_green_detail.2x2chorus_low_pre_delay', 3)).toBe('1.5 ms');
    expect(f('patch.other.chain', 0)).toBe('1: BST→AMP→MOD→FX→DLY');
  });

  it('picks labels that depend on the block', () => {
    expect(f('patch.send_return.position', 1)).toBe('POST REV');
    expect(f('patch.eq1.position', 1)).toBe('AMP OUT');
    expect(f('patch.pedal_fx.position', 1)).toBe('POST AMP');
    expect(f('patch.solo_delay.filter', 2)).toBe('TAPE ECHO');
    expect(f('patch.delay_green.filter', 1)).toBe('ON');
  });

  it('formats system settings', () => {
    expect(f('system.power_control.half_power_adjust', 4)).toBe('HALF');
    expect(f('system.usb.out_lev', 50)).toBe('100%');
    expect(f('system.midi_cc.booster', 31)).toBe('CC#64');
    expect(f('system.midi.channel', 0)).toBe('Ch.1');
  });

  it('parses typed values', () => {
    expect(p('patch.eq1_peq.low_gain', '-4dB')).toBe(-4);
    expect(p('patch.eq1_peq.low_gain', '99')).toBe(20); // clamped
    expect(p('patch.eq1_ge10.1khz', '+2.5')).toBe(5);
    expect(p('patch.reverb_green.time', '3 s')).toBe(30);
    expect(p('patch.delay_green.type', 'tape')).toBe(4);
    expect(p('patch.booster_green.type', 'rat')).toBe(14);
    expect(p('patch.mod_green_detail.phaser_step_rate', 'off')).toBe(-1);
    expect(p('patch.eq1_peq.low_gain', 'abc')).toBeNull();
  });

  it('has a label for every value of every selector', () => {
    for (const [path, ref] of PARAMS) {
      if (ref.param.kind === 'ascii16') continue;
      const d = displayFor(path);
      if (!d.options) continue;
      expect(d.options.length, path).toBe(ref.param.max - ref.param.min + 1);
    }
  });

  it('formats every parameter without throwing', () => {
    for (const [path, ref] of PARAMS) {
      const v = ref.param.kind === 'ascii16' ? 'NAME' : ref.param.min;
      expect(typeof formatValue(path, v)).toBe('string');
    }
  });
});
