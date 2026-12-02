/**
 * How each parameter is shown and typed: value labels, units and scaling.
 * Works on display values (see params.ts: raw = display + ofs).
 */

import { getParam, type Param } from './params';

export interface Display {
  /** Display value -> text, e.g. -4 -> "-4 dB", 2 -> "HALL". */
  format(value: number): string;
  /** Text typed by the user -> display value, or null if it doesn't parse. Result is clamped to range. */
  parse(text: string): number | null;
  /** Labels for selector parameters, indexed by (value - min). */
  options?: readonly string[];
}

// ------------------------------------------------------------- label lists

export const COLORS = ['GREEN', 'RED', 'YELLOW'] as const;
export const COLOR_KEYS = ['green', 'red', 'yellow'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

export const AMP_TYPES = ['ACOUSTIC', 'CLEAN', 'PUSHED', 'CRUNCH', 'LEAD', 'BROWN'];
export const BOOSTER_TYPES = [
  'MID BOOST', 'CLEAN BOOST', 'TREBLE BOOST', 'CRUNCH OD', 'NATURAL OD', 'WARM OD', 'FAT DS', 'METAL DS', 'OCT FUZZ', 'BLUES DRIVE',
  'OVERDRIVE', 'T-SCREAM', 'TURBO OD', 'DISTORTION', 'RAT', 'GUV DS', 'DST+', 'METAL ZONE', "'60S FUZZ", 'MUFF FUZZ', 'HM-2', 'METAL CORE',
  'CENTA OD',
];
export const FX_TYPES = [
  'T.WAH', 'AUTO WAH', 'PEDAL WAH', 'COMP', 'LIMITER', 'GRAPHIC EQ', 'PARAMETRIC EQ', 'GUITAR SIM', 'SLOW GEAR', 'WAVE SYNTH', 'OCTAVE',
  'PITCH SHIFTER', 'HARMONIST', 'AC.PROCESSOR', 'PHASER', 'FLANGER', 'TREMOLO', 'ROTARY', 'UNI-V', 'SLICER', 'VIBRATO', 'RING MOD',
  'HUMANIZER', 'CHORUS', 'AC.GUITAR SIM', 'PHASER 90E', 'FLANGER 117E', 'WAH 95E', 'DC-30', 'HEAVY OCTAVE', 'PEDAL BEND',
];
export const DELAY_TYPES = ['DIGITAL', 'PAN', 'STEREO', 'ANALOG', 'TAPE ECHO', 'REVERSE', 'MODULATE', 'SDE-3000'];
export const REVERB_TYPES = ['PLATE', 'ROOM', 'HALL', 'SPRING', 'MODULATE'];

/**
 * Signal-chain orders by `patch.other.chain` (0-8). Only the blocks whose
 * place changes are listed; PEDAL FX comes first and FV, SEND/RETURN, DELAY2
 * and REVERB come last (their exact places depend on their own settings).
 */
export const CHAIN_ORDERS: readonly (readonly string[])[] = [
  ['BOOSTER', 'AMP', 'MOD', 'FX', 'DELAY'],
  ['BOOSTER', 'MOD', 'AMP', 'FX', 'DELAY'],
  ['BOOSTER', 'MOD', 'FX', 'AMP', 'DELAY'],
  ['BOOSTER', 'MOD', 'FX', 'DELAY', 'AMP'],
  ['MOD', 'BOOSTER', 'AMP', 'FX', 'DELAY'],
  ['MOD', 'BOOSTER', 'FX', 'AMP', 'DELAY'],
  ['MOD', 'BOOSTER', 'FX', 'DELAY', 'AMP'],
  ['MOD', 'FX', 'BOOSTER', 'AMP', 'DELAY'],
  ['MOD', 'FX', 'BOOSTER', 'DELAY', 'AMP'],
];
const CHAIN_LABELS = CHAIN_ORDERS.map((o, i) => `${i + 1}: ${o.map((b) => (b === 'BOOSTER' ? 'BST' : b === 'DELAY' ? 'DLY' : b)).join('→')}`);

const OFF_ON = ['OFF', 'ON'];
const LOW_CUT = ['FLAT', '20.0Hz', '25.0Hz', '31.5Hz', '40.0Hz', '50.0Hz', '63.0Hz', '80.0Hz', '100Hz', '125Hz', '160Hz', '200Hz', '250Hz', '315Hz', '400Hz', '500Hz', '630Hz', '800Hz'];
const FREQ = [
  '20.0Hz', '25.0Hz', '31.5Hz', '40.0Hz', '50.0Hz', '63.0Hz', '80.0Hz', '100Hz', '125Hz', '160Hz', '200Hz', '250Hz', '315Hz', '400Hz',
  '500Hz', '630Hz', '800Hz', '1.00kHz', '1.25kHz', '1.60kHz', '2.00kHz', '2.50kHz', '3.15kHz', '4.00kHz', '5.00kHz', '6.30kHz', '8.00kHz', '10.0kHz',
];
const HIGH_CUT = ['630Hz', '800Hz', '1.00kHz', '1.25kHz', '1.60kHz', '2.00kHz', '2.50kHz', '3.15kHz', '4.00kHz', '5.00kHz', '6.30kHz', '8.00kHz', '10.0kHz', '12.5kHz', 'FLAT'];
const Q = ['0.5', '1', '2', '4', '8', '16'];
const XOVER = ['100Hz', '125Hz', '160Hz', '200Hz', '250Hz', '315Hz', '400Hz', '500Hz', '630Hz', '800Hz', '1.00kHz', '1.25kHz', '1.60kHz', '2.00kHz', '2.50kHz', '3.15kHz', '4.00kHz'];
const FLANGER_LOW_CUT = ['FLAT', '55Hz', '110Hz', '165Hz', '200Hz', '280Hz', '340Hz', '400Hz', '500Hz', '630Hz', '800Hz'];
const HARMONY = [
  '-2oct', '-14th', '-13th', '-12th', '-11th', '-10th', '-9th', '-1oct', '-7th', '-6th', '-5th', '-4th', '-3rd', '-2nd', 'UNISON',
  '+2nd', '+3rd', '+4th', '+5th', '+6th', '+7th', '+1oct', '+9th', '+10th', '+11th', '+12th', '+13th', '+14th', '+2oct', 'USER',
];
const KEYS = ['C (Am)', 'Db (Bbm)', 'D (Bm)', 'Eb (Cm)', 'E (C#m)', 'F (Dm)', 'F# (D#m)', 'G (Em)', 'Ab (Fm)', 'A (F#m)', 'Bb (Gm)', 'B (G#m)'];
const RATIO = ['1:1', '1.2:1', '1.4:1', '1.6:1', '1.8:1', '2:1', '2.3:1', '2.6:1', '3:1', '3.5:1', '4:1', '5:1', '6:1', '8:1', '10:1', '12:1', '20:1', 'INF:1'];
const MIDI_CC = [...Array.from({ length: 31 }, (_, i) => `CC#${i + 1}`), ...Array.from({ length: 32 }, (_, i) => `CC#${i + 64}`)];
export const EXP_FUNCTIONS = ['VOLUME', 'FOOT VOLUME', 'PEDAL FX', 'PEDAL FX/FV', 'BOOSTER', 'MOD', 'FX', 'DELAY', 'DELAY2', 'REVERB'];
const GAFC_FUNCTIONS = [
  'BANK A/B', 'PEDAL FX ON/OFF', 'SEND/RETURN ON/OFF', 'EQ ON/OFF', 'DELAY TAP', 'DELAY2 TAP', 'BOOSTER SOLO ON/OFF', 'SOLO ON/OFF',
  'GLOBAL EQ ON/OFF', 'EQ2 ON/OFF',
];
/** Patch numbers: 0 = PANEL, 1-4 = bank A, 5-8 = bank B. */
export const PATCH_NAMES = ['PANEL', 'A: CH1', 'A: CH2', 'A: CH3', 'A: CH4', 'B: CH1', 'B: CH2', 'B: CH3', 'B: CH4'];

/** Selector labels by parameter key; a function gets the full path for keys whose labels depend on the block. */
const OPTIONS: Record<string, readonly string[] | ((path: string) => readonly string[] | undefined)> = {
  // patch
  chain: CHAIN_LABELS,
  cabinet_resonance: ['VINTAGE', 'MODERN', 'DEEP'],
  master_key: KEYS,
  booster_color: COLORS,
  mod_color: COLORS,
  fx_color: COLORS,
  delay_color: COLORS,
  reverb_color: COLORS,
  type: (path) => {
    if (path.includes('.booster_')) return BOOSTER_TYPES;
    if (/\.(mod|fx)_(green|red|yellow)\.type$/.test(path)) return FX_TYPES;
    if (/\.delay2?_/.test(path)) return DELAY_TYPES;
    if (path.includes('.reverb_')) return REVERB_TYPES;
    if (path.includes('.amp.')) return AMP_TYPES;
    if (path.includes('.contour_')) return ['1', '2', '3', '4'];
    if (path.includes('.pedal_fx.')) return ['PEDAL WAH', 'PEDAL BEND', 'WAH 95E'];
    if (/\.eq\d\.type$/.test(path) || path.includes('.global_each_')) return ['PARAMETRIC EQ', 'GE-10'];
    return undefined;
  },
  layer_mode: ['DELAY', 'DLY+REV', 'REVERB'],
  knob: ['OFF', '1', '2', '3'], // contour
  position: (path) => {
    if (path.includes('.pedal_fx.')) return ['INPUT', 'POST AMP'];
    if (path.includes('.send_return.')) return ['POST FV', 'POST REV', 'PRE FV'];
    if (path.includes('.solo_eq.')) return ['INPUT', 'POST AMP'];
    if (/\.eq\d\./.test(path)) return ['AMP IN', 'AMP OUT'];
    if (path.includes('.global_each_')) return ['INPUT', 'OUTPUT', 'LINE OUT', 'SP OUT'];
    return undefined;
  },
  mode: (path) => (path.includes('.send_return.') ? ['SERIES', 'PARALLEL'] : undefined),
  // FX details
  twah_mode: ['LPF', 'BPF'],
  awah_mode: ['LPF', 'BPF'],
  twah_polarity: ['DOWN', 'UP'],
  pedalwah_wah_type: ['CRY WAH', 'VO WAH', 'FAT WAH', 'LIGHT WAH', '7STRING WAH', 'RESO WAH'],
  comp_type: ['BOSS COMP', 'HI-BAND', 'LIGHT', 'D-COMP', 'ORANGE', 'FAT', 'MILD'],
  limiter_type: ['BOSS LIMITER', 'RACK 160D', 'VTG RACK U'],
  limiter_ratio: RATIO,
  guitarsim_type: ['S→H', 'H→S', 'H→HF', 'S→HOLLOW', 'H→HOLLOW', 'S→AC', 'H→AC', 'P→AC'],
  wavesynth_wave: ['SAW', 'SQUARE'],
  octave_range: ['RANGE1', 'RANGE2', 'RANGE3', 'RANGE4'],
  pitchshift_voice: ['1VOICE', '2VOICE'],
  pitchshift_mode1: ['FAST', 'MEDIUM', 'SLOW', 'MONO'],
  pitchshift_mode2: ['FAST', 'MEDIUM', 'SLOW', 'MONO'],
  harmonist_voice: ['1VOICE', '2VOICE'],
  harmonist_harmony1: HARMONY,
  harmonist_harmony2: HARMONY,
  acprocess_type: ['SMALL', 'MEDIUM', 'BRIGHT', 'POWER'],
  acprocess_middle_freq: FREQ,
  phaser_type: ['4STAGE', '8STAGE', '12STAGE', 'BiPHASE'],
  flanger_low_cut: FLANGER_LOW_CUT,
  slicer_pattern: Array.from({ length: 20 }, (_, i) => `P${i + 1}`),
  ringmod_mode: ['NORMAL', 'INTELLIGENT'],
  humanizer_mode: ['PICKING', 'AUTO'],
  humanizer_vowel1: ['a', 'e', 'i', 'o', 'u'],
  humanizer_vowel2: ['a', 'e', 'i', 'o', 'u'],
  '2x2chorus_xover_frequency': XOVER,
  ephaser_script: OFF_ON,
  dc30_select: ['CHORUS', 'ECHO'],
  dc30_output: ['D+E', 'D/E'],
  // delay
  lpf: ['8kHz', '17kHz'],
  filter: (path) => (path.includes('.solo_delay.') ? ['OFF', 'ANALOG', 'TAPE ECHO'] : OFF_ON),
  feedback_phase: ['NORMAL', 'INVERSE'],
  delay_phase: ['NORMAL', 'INVERSE'],
  carryover: OFF_ON,
  // assigns
  function: EXP_FUNCTIONS,
  fs1_tip: ['CH 1/2', 'BANK A/B', 'SOLO ON/OFF'],
  fs1_ring: ['CH 1/2', 'BANK A/B', 'SOLO ON/OFF'],
  fs1: GAFC_FUNCTIONS,
  fs2: GAFC_FUNCTIONS,
  fs3: GAFC_FUNCTIONS,
  // system
  global_eq_select: ['1', '2', '3'],
  select: (path) => (path.includes('.lineout.') ? ['M1', 'M2'] : undefined),
  lineout_airfeel_mode: ['REC', 'LIVE', 'BLEND'],
  mic_type: ['DYN57', 'DYN421', 'CND451', 'CND87', 'RBN121'],
  hpf_type: ['FLAT', '-6dB/oct', '-12dB/oct', '-18dB/oct', '-24dB/oct'],
  half_power_adjust: ['10%', '20%', '30%', '40%', 'HALF', '60%', '70%', '80%', '90%'],
  sw1_function: GAFC_FUNCTIONS,
  sw2_function: GAFC_FUNCTIONS,
  sw3_function: GAFC_FUNCTIONS,
  sw4_function: GAFC_FUNCTIONS,
  panel_function: GAFC_FUNCTIONS,
  channel: Array.from({ length: 16 }, (_, i) => `Ch.${i + 1}`),
  patch_number: [...PATCH_NAMES, '(unused)'],
  input_mode: ['MODE 1', 'MODE 2', 'MODE 3', 'MODE 4'],
};

const OFF_ON_KEYS = new Set(['sw', 'loopback', 'global_eq_sw', 'stereoexpand_sw', 'solo_sw', 'mod_sw', 'poweramp_variation', 'preamp_variation']);

// ------------------------------------------------------------- builders

const clamp = (p: Param, v: number) => Math.min(p.max, Math.max(p.min, v));
const signed = (v: number, s: string) => (v > 0 ? '+' : '') + s;
/** Pull the first number out of typed text ("-4dB" -> -4, "1.5 s" -> 1.5). */
const num = (text: string) => {
  const m = text.replace(',', '.').match(/[-+]?\d*\.?\d+/);
  return m ? Number(m[0]) : null;
};

function optionsDisplay(p: Param, options: readonly string[]): Display {
  return {
    options,
    format: (v) => options[v - p.min] ?? String(v),
    parse: (text) => {
      const t = text.trim().toUpperCase();
      const i = options.findIndex((o) => o.toUpperCase() === t);
      if (i >= 0) return p.min + i;
      // Unambiguous prefix, e.g. "tape" -> TAPE ECHO
      const hits = options.map((o, j) => [o.toUpperCase(), j] as const).filter(([o]) => o.startsWith(t));
      return t && hits.length === 1 ? p.min + hits[0][1] : null;
    },
  };
}

function numberDisplay(p: Param, format: (v: number) => string, toValue: (n: number) => number = (n) => n): Display {
  return {
    format,
    parse: (text) => {
      const n = num(text);
      return n === null ? null : clamp(p, Math.round(toValue(n)));
    },
  };
}

/** ±12 dB in half-dB steps: the GE-10 EQs (patch and global) and the SOLO EQ gains. */
function isHalfDb(path: string, p: Param): boolean {
  if (p.min !== -24 || p.max !== 24) return false;
  return /\.(eq\d_ge10|global_ge10_\d)\./.test(path) || /\.solo_eq\.(low_gain|mid_gain|high_gain|level)$/.test(path);
}

function build(path: string, p: Param): Display {
  const key = path.slice(path.lastIndexOf('.') + 1);

  const opt = OPTIONS[key];
  const list = typeof opt === 'function' ? opt(path) : opt;
  if (list) return optionsDisplay(p, list);
  if (p.min === 0 && p.max === 1 && (key.endsWith('_sw') || OFF_ON_KEYS.has(key))) return optionsDisplay(p, OFF_ON);
  if (key.endsWith('low_cut') && p.max === 17) return optionsDisplay(p, LOW_CUT);
  if (key.endsWith('high_cut') && p.max === 14) return optionsDisplay(p, HIGH_CUT);
  if ((key.endsWith('_freq') || key === 'mid_freq') && p.max === 27) return optionsDisplay(p, FREQ);
  if (key.endsWith('_q') && p.max === 5) return optionsDisplay(p, Q);
  if (path.startsWith('system.midi_cc.')) return optionsDisplay(p, MIDI_CC);

  if (isHalfDb(path, p)) return numberDisplay(p, (v) => signed(v, (v / 2).toFixed(1)) + ' dB', (n) => n * 2);
  // Whole-dB gains: parametric EQs, the FX graphic EQ, USB and power-amp-in levels.
  if (p.min === -20 && p.max === 20) return numberDisplay(p, (v) => signed(v, String(v)) + ' dB');
  if (key.endsWith('pre_delay') && key.startsWith('2x2chorus')) {
    return numberDisplay(p, (v) => (v / 2).toFixed(1) + ' ms', (n) => n * 2);
  }
  if (key === 'time' && path.includes('.reverb_')) {
    return numberDisplay(p, (v) => (v / 10).toFixed(1) + ' s', (n) => n * 10);
  }
  if (key === 'time' || key.includes('pre_delay') || key === 'dc30_echo_repeat_rate') return numberDisplay(p, (v) => `${v} ms`);
  if (key === 'tap_time') return numberDisplay(p, (v) => `${v}%`);
  if (key === 'phaser_step_rate') {
    const d = numberDisplay(p, (v) => (v < 0 ? 'OFF' : String(v)));
    return { ...d, parse: (t) => (/^\s*off\s*$/i.test(t) ? -1 : d.parse(t)) };
  }
  if (p.min === -1 && path.includes('knob')) return numberDisplay(p, (v) => (v < 0 ? '—' : String(v)));
  if (path.startsWith('system.usb.') && key.endsWith('lev')) return numberDisplay(p, (v) => `${v * 2}%`, (n) => n / 2);
  if (path.startsWith('system.lineout_') && (key === 'mic_distance' || key === 'mic_position')) return numberDisplay(p, (v) => `${v} cm`);
  if (path === 'system.power_amp_in.frequency') return numberDisplay(p, (v) => `${v} Hz`);
  if (p.min < 0) return numberDisplay(p, (v) => signed(v, String(v)));
  return numberDisplay(p, String);
}

const cache = new Map<string, Display>();

/** Display rules for the parameter at `path`. */
export function displayFor(path: string): Display {
  let d = cache.get(path);
  if (!d) {
    d = build(path, getParam(path).param);
    cache.set(path, d);
  }
  return d;
}

/** Convenience: format a display value for `path`. */
export function formatValue(path: string, value: number | string): string {
  return typeof value === 'string' ? value.trimEnd() : displayFor(path).format(value);
}
