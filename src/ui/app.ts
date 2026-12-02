/**
 * Editor layout, following the structure of the amp's own editor:
 *
 *   top bar     connection · Backup/Restore · MENU (system settings)
 *   patch bar   patch name · WRITE · COMPARE · A/B · effect pages
 *   front panel AMP (type, variation, knobs, BLOOM, CONTOUR) · the five effect
 *               buttons with their GREEN/RED/YELLOW variations · SOLO · chain
 *   page        the selected effect, showing the variation that is selected
 *
 * BOOSTER, MOD, FX, DELAY and REVERB each have three variations (colours);
 * the colour selected on the panel is the one that plays and the one shown.
 * DELAY2 follows the REVERB colour, as on the amp.
 */

import {
  CHAIN_ORDERS,
  COLOR_KEYS,
  type ColorKey,
  displayFor,
} from '../lib/display';
import { LEAVES } from '../lib/params';
import { openWebMidi } from '../lib/webmidi';
import { choiceButtons, colorSelect, dial, enableWhen, fader, field, knob, ledButton, nameField, powerButton, select, selectorKnob, toggle } from './controls';
import { autoSnapshot, openBackupDialog, openRestoreDialog } from './backup';
import { openCompareDialog } from './compare';
import { librarySection, PatchLibrary } from './library';
import { openWriteDialog, slotSidebar } from './slots';
import type { AmpStore } from './store';

type Page = 'booster' | 'mod' | 'fx' | 'delay' | 'delay2' | 'reverb' | 'solo' | 'contour' | 'pedalfx' | 'eq' | 'eq2' | 'ns' | 'sr' | 'assign' | 'menu';
type Tint = 'brown' | 'green' | 'grey' | 'teal' | 'slate';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function row(...children: HTMLElement[]): HTMLElement {
  const r = el('div', 'row');
  r.append(...children);
  return r;
}

function stack(...children: HTMLElement[]): HTMLElement {
  const s = el('div', 'stack');
  s.append(...children);
  return s;
}

/** Page block: colored header bar (optional power switch), then a body. */
function block(store: AmpStore, title: string, tint: Tint, body: HTMLElement[], opts: { sw?: string; grow?: number } = {}): HTMLElement {
  const b = el('section', `block tint-${tint}`);
  if (opts.grow) b.style.flexGrow = String(opts.grow);
  const head = el('header', 'block-head');
  if (opts.sw) head.append(powerButton(store, opts.sw, { label: title }));
  head.append(el('h2', 'block-title', title));
  const content = el('div', 'block-body');
  content.append(...body);
  b.append(head, content);
  if (opts.sw) store.watch(opts.sw, (v) => b.classList.toggle('off', Number(v) === 0));
  return b;
}

function narrow(b: HTMLElement): HTMLElement {
  b.classList.add('narrow');
  return b;
}

/** A "TYPE [dropdown]" line under a block header. */
function typeLine(...controls: HTMLElement[]): HTMLElement {
  const l = el('div', 'type-line');
  l.append(...controls);
  return l;
}

/** Show one of several views depending on a parameter's value. */
function switcher(store: AmpStore, path: string, view: (v: number) => HTMLElement): HTMLElement {
  const host = el('div', 'switcher');
  let current = NaN;
  store.watch(path, (v) => {
    const n = Number(v);
    if (n === current) return;
    current = n;
    host.replaceChildren(view(n));
  });
  return host;
}

const colorOf = (n: number): ColorKey => COLOR_KEYS[Math.max(0, Math.min(2, n))];

/** "pedal_position" -> "Pedal position"; keeps EQ/FX abbreviations readable. */
function labelFor(key: string): string {
  const t = key.replace(/_/g, ' ').toLowerCase().replace(/\b(eq|peq|geq|fx|ns|dc30)\b/g, (m) => m.toUpperCase());
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A dial, or a dropdown for long lists of names. */
function control(store: AmpStore, path: string, label: string): HTMLElement {
  const opts = displayFor(path).options;
  return opts && opts.length > 4 ? select(store, path, { label }) : dial(store, path, { label });
}

const GE10_BANDS = ['31hz', '62hz', '125hz', '250hz', '500hz', '1khz', '2khz', '4khz', '8khz', '16khz'];
const GE10_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

function parametricEq(store: AmpStore, base: string): HTMLElement {
  const d = (k: string, label: string) => dial(store, `${base}.${k}`, { label, size: 56 });
  return stack(
    row(d('low_gain', 'Low gain'), d('lowmid_gain', 'Low-mid gain'), d('highmid_gain', 'High-mid gain'), d('high_gain', 'High gain'), d('level', 'Level')),
    row(d('low_cut', 'Low cut'), d('lowmid_freq', 'Low-mid freq'), d('highmid_freq', 'High-mid freq'), d('high_cut', 'High cut')),
    row(el('div', 'dial-spacer'), d('lowmid_q', 'Low-mid Q'), d('highmid_q', 'High-mid Q')),
  );
}

function graphicEq(store: AmpStore, base: string): HTMLElement {
  const r = el('div', 'row faders');
  r.append(...GE10_BANDS.map((b, i) => fader(store, `${base}.${b}`, { label: GE10_LABELS[i] })), fader(store, `${base}.level`, { label: 'Level' }));
  return r;
}

// ------------------------------------------------------------- front panel

const EFFECTS: { page: Page; name: string; sw: string; color: string }[] = [
  { page: 'booster', name: 'BOOSTER', sw: 'patch.sw.booster_sw', color: 'patch.color.booster_color' },
  { page: 'mod', name: 'MOD', sw: 'patch.sw.mod_sw', color: 'patch.color.mod_color' },
  { page: 'fx', name: 'FX', sw: 'patch.sw.fx_sw', color: 'patch.color.fx_color' },
  { page: 'delay', name: 'DELAY', sw: 'patch.sw.delay_sw', color: 'patch.color.delay_color' },
  { page: 'reverb', name: 'REVERB', sw: 'patch.sw.reverb_sw', color: 'patch.color.reverb_color' },
];

function frontPanel(store: AmpStore, go: (p: Page) => void): HTMLElement {
  const panel = el('div', 'amp');
  const sections = el('div', 'amp-row');
  const section = (title: string, ...content: HTMLElement[]) => {
    const sec = el('div', 'amp-section');
    sec.append(el('div', 'amp-section-title', title), ...content);
    return sec;
  };
  const knobs = (...k: HTMLElement[]) => {
    const r = el('div', 'knobs');
    r.append(...k);
    return r;
  };
  const panelKnob = (path: string, label: string) => knob(store, path, { label, size: 50, showValue: true });
  const labelled = (control: HTMLElement, label: string) => {
    const w = el('div', 'panel-switch');
    w.append(control, el('span', 'control-label', label));
    return w;
  };

  const ampType = stack(
    selectorKnob(store, 'patch.amp.type', { label: 'Amp type', size: 58 }),
    labelled(ledButton(store, 'patch.amp.preamp_variation', { label: 'Variation', color: 'amber' }), 'Variation'),
  );
  ampType.classList.add('amp-type');
  sections.append(
    section('AMP', row(ampType, knobs(panelKnob('patch.amp.gain', 'Gain'), panelKnob('patch.amp.volume', 'Volume')))),
    section(
      'EQUALIZER',
      knobs(panelKnob('patch.amp.bass', 'Bass'), panelKnob('patch.amp.middle', 'Middle'), panelKnob('patch.amp.treble', 'Treble'), panelKnob('patch.amp.presence', 'Presence')),
    ),
    section(
      'POWER AMP',
      knobs(panelKnob('patch.amp.resonance', 'Resonance')),
      stack(
        labelled(ledButton(store, 'patch.amp.poweramp_variation', { label: 'Bloom', color: 'amber' }), 'Bloom'),
        select(store, 'patch.other.cabinet_resonance', { label: 'Cab resonance' }),
      ),
    ),
    section(
      'CONTOUR',
      choiceButtons(store, ['OFF', '1', '2', '3'].map((label, i) => ({ label, values: { 'patch.contour.knob': i } })), { label: 'Contour' }),
    ),
  );

  // Effect buttons: on/off LED, colour, and a link to the page.
  const fx = el('div', 'fx-buttons');
  for (const e of EFFECTS) {
    const cell = el('div', 'fx-button');
    const name = el('button', 'fx-name', e.name);
    name.type = 'button';
    name.title = `Edit ${e.name}`;
    name.addEventListener('click', () => go(e.page));
    cell.append(ledButton(store, e.sw, { label: `${e.name} on/off`, color: 'green' }), name, colorSelect(store, e.color, { label: e.name, compact: true }));
    store.watch(e.color, (v) => (cell.dataset.color = colorOf(Number(v))));
    fx.append(cell);
  }
  const solo = el('div', 'fx-button');
  const soloName = el('button', 'fx-name', 'SOLO');
  soloName.type = 'button';
  soloName.addEventListener('click', () => go('solo'));
  solo.append(ledButton(store, 'patch.solo.sw', { label: 'Solo on/off', color: 'amber' }), soloName);
  fx.append(solo);
  sections.append(section('EFFECTS', fx));
  panel.append(sections, chainStrip(store, go));
  return panel;
}

/** The signal chain as a row of blocks, lit when on; the dropdown picks the order. */
function chainStrip(store: AmpStore, go: (p: Page) => void): HTMLElement {
  const wrap = el('div', 'chain');
  const strip = el('div', 'chain-blocks');
  const sw: Record<string, [string, Page | null]> = {
    'PEDAL FX': ['patch.pedal_fx.sw', 'pedalfx'],
    BOOSTER: ['patch.sw.booster_sw', 'booster'],
    MOD: ['patch.sw.mod_sw', 'mod'],
    FX: ['patch.sw.fx_sw', 'fx'],
    AMP: ['', null],
    DELAY: ['patch.sw.delay_sw', 'delay'],
    DELAY2: ['patch.sw.delay2_sw', 'delay2'],
    REVERB: ['patch.sw.reverb_sw', 'reverb'],
  };
  const unwatch: (() => void)[] = [];
  const draw = () => {
    unwatch.splice(0).forEach((u) => u());
    const order = ['PEDAL FX', ...CHAIN_ORDERS[store.getNumber('patch.other.chain')] ?? CHAIN_ORDERS[0], 'DELAY2', 'REVERB'];
    strip.replaceChildren(
      ...order.flatMap((name, i) => {
        const [path, page] = sw[name];
        const b = el('button', `chain-block${name === 'AMP' ? ' amp-block' : ''}`, name);
        b.type = 'button';
        if (page) b.addEventListener('click', () => go(page));
        else b.disabled = true;
        if (path) unwatch.push(store.watch(path, (v) => b.classList.toggle('on', Number(v) === 1)));
        else b.classList.add('on');
        return i ? [el('span', 'chain-arrow', '→'), b] : [b];
      }),
    );
  };
  store.watch('patch.other.chain', draw);
  wrap.append(select(store, 'patch.other.chain', { label: 'Chain' }), strip);
  return wrap;
}

// ------------------------------------------------------------- effect pages

/** Header line for an effect with variations: the colour tabs and the type. */
function variationLine(store: AmpStore, colorPath: string, label: string, ...rest: HTMLElement[]): HTMLElement {
  return typeLine(colorSelect(store, colorPath, { label }), ...rest);
}

function boosterPage(store: AmpStore): HTMLElement[] {
  const color = 'patch.color.booster_color';
  const view = (c: ColorKey) => {
    const b = `patch.booster_${c}`;
    const d = (k: string, label: string) => dial(store, `${b}.${k}`, { label });
    return stack(
      typeLine(select(store, `${b}.type`, { label: 'Type' })),
      row(d('drive', 'Drive'), d('bottom', 'Bottom'), d('tone', 'Tone'), d('effect_level', 'Effect level'), d('direct_mix', 'Direct mix')),
      row(toggle(store, `${b}.solo_sw`, { label: 'SOLO', color: 'amber' }), d('solo_level', 'Solo level')),
    );
  };
  return [
    block(store, 'BOOSTER', 'brown', [variationLine(store, color, 'Booster'), switcher(store, color, (v) => view(colorOf(v)))], {
      sw: 'patch.sw.booster_sw',
      grow: 1,
    }),
  ];
}

/** FX type index -> the prefix of its settings in the detail block. */
const FX_PREFIX = [
  'twah', 'awah', 'pedalwah', 'comp', 'limiter', 'geq', 'peq', 'guitarsim', 'slowgear', 'wavesynth', 'octave', 'pitchshift', 'harmonist',
  'acprocess', 'phaser', 'flanger', 'tremolo', 'rotary', 'univ', 'slicer', 'vibrato', 'ringmod', 'humanizer', '2x2chorus', 'acsim',
  'ephaser', 'eflanger', 'ewah', 'dc30', 'heavyoctave', 'bend',
];
const FX_GEQ = 5;
const FX_PEQ = 6;
const FX_HARMONIST = 12;

/** The settings of one MOD/FX type, built from the detail block. */
function fxDetail(store: AmpStore, detail: string, type: number): HTMLElement {
  const prefix = FX_PREFIX[type];
  if (type === FX_GEQ) {
    const r = el('div', 'row faders');
    const bands = ['31hz', '62hz', '125hz', '250hz', '500hz', '1khz', '2khz', '4khz', '8khz', '16khz'];
    r.append(...bands.map((b, i) => fader(store, `${detail}.geq_${b}`, { label: GE10_LABELS[i] })), fader(store, `${detail}.geq_level`, { label: 'Level' }));
    return r;
  }
  if (type === FX_PEQ) {
    const d = (k: string, label: string) => dial(store, `${detail}.peq_${k}`, { label, size: 56 });
    return stack(
      row(d('low_gain', 'Low gain'), d('lowmid_gain', 'Low-mid gain'), d('highmid_gain', 'High-mid gain'), d('high_gain', 'High gain'), d('level', 'Level')),
      row(d('low_cut', 'Low cut'), d('lowmid_freq', 'Low-mid freq'), d('highmid_freq', 'High-mid freq'), d('high_cut', 'High cut')),
      row(el('div', 'dial-spacer'), d('lowmid_q', 'Low-mid Q'), d('highmid_q', 'High-mid Q')),
    );
  }
  const leaf = LEAVES.get(detail)!;
  const keys = leaf.params.map((p) => p.key).filter((k) => k.startsWith(prefix + '_'));
  const isUserScale = (k: string) => type === FX_HARMONIST && /^harmonist_[a-g](s|b)?[12]$/i.test(k);
  const main = keys.filter((k) => !isUserScale(k)).map((k) => control(store, `${detail}.${k}`, labelFor(k.slice(prefix.length + 1))));
  // Dropdowns (modes, waveforms) on one line, then the dials in rows of six.
  const selects = main.filter((c) => c.classList.contains('select'));
  const dials = main.filter((c) => !c.classList.contains('select'));
  const out = stack();
  if (selects.length) out.append(typeLine(...selects));
  for (let i = 0; i < dials.length; i += 6) out.append(row(...dials.slice(i, i + 6)));
  if (type === FX_HARMONIST) {
    out.append(row(select(store, 'patch.other.master_key', { label: 'Key' })));
    for (const voice of ['1', '2']) {
      const notes = keys.filter((k) => isUserScale(k) && k.endsWith(voice));
      const sub = el('div', 'subsection');
      sub.append(el('h3', 'subsection-title', `USER SCALE · VOICE ${voice}`));
      const r = row(...notes.map((k) => dial(store, `${detail}.${k}`, { label: k.charAt(10).toUpperCase() + k.slice(11, -1).replace('s', '♯').replace('b', '♭'), size: 44 })));
      r.classList.add('small-dials');
      sub.append(r);
      out.append(enableWhen(store, sub, `${detail}.harmonist_harmony${voice}`, (v) => v === 29));
    }
  }
  return out;
}

function modFxPage(store: AmpStore, group: 'mod' | 'fx'): HTMLElement[] {
  const color = `patch.color.${group}_color`;
  const name = group === 'mod' ? 'MOD' : 'FX';
  const view = (c: ColorKey) => {
    const t = `patch.${group}_${c}.type`;
    const detail = `patch.${group}_${c}_detail`;
    return stack(typeLine(select(store, t, { label: 'Type' })), switcher(store, t, (v) => fxDetail(store, detail, v)));
  };
  return [
    block(store, name, group === 'mod' ? 'teal' : 'slate', [variationLine(store, color, name), switcher(store, color, (v) => view(colorOf(v)))], {
      sw: `patch.sw.${group}_sw`,
      grow: 1,
    }),
  ];
}

const DELAY_PAN = 1;
const DELAY_MODULATE = 6;
const DELAY_SDE3000 = 7;

function delayView(store: AmpStore, b: string): HTMLElement {
  const d = (k: string, label: string) => dial(store, `${b}.${k}`, { label });
  const when = (node: HTMLElement, f: (v: number) => boolean) => enableWhen(store, node, `${b}.type`, f);
  const sde = (node: HTMLElement) => when(node, (v) => v === DELAY_SDE3000);
  return stack(
    typeLine(select(store, `${b}.type`, { label: 'Type' })),
    row(d('time', 'Time'), d('feedback', 'Feedback'), d('high_cut', 'High cut'), d('effect_level', 'Effect level'), d('direct_level', 'Direct level')),
    row(
      when(d('tap_time', 'Tap time'), (v) => v === DELAY_PAN),
      when(d('mod_rate', 'Mod rate'), (v) => v === DELAY_MODULATE || v === DELAY_SDE3000),
      when(d('mod_depth', 'Mod depth'), (v) => v === DELAY_MODULATE || v === DELAY_SDE3000),
    ),
    row(sde(d('lpf', 'Range')), sde(d('filter', 'Filter')), sde(d('feedback_phase', 'Feedback phase')), sde(d('delay_phase', 'Delay phase')), sde(d('mod_sw', 'Mod sw'))),
  );
}

function delayPage(store: AmpStore, which: 'delay' | 'delay2'): HTMLElement[] {
  // DELAY2 has no colour button of its own: it follows the REVERB colour.
  const color = which === 'delay' ? 'patch.color.delay_color' : 'patch.color.reverb_color';
  const name = which === 'delay' ? 'DELAY' : 'DELAY2';
  const note = which === 'delay2' ? [el('p', 'note', 'DELAY2 follows the REVERB colour.')] : [];
  return [
    block(
      store,
      name,
      'grey',
      [variationLine(store, color, which === 'delay' ? 'Delay' : 'Reverb (and Delay2)', ...note), switcher(store, color, (v) => delayView(store, `patch.${which}_${colorOf(v)}`))],
      { sw: `patch.sw.${which}_sw`, grow: 1 },
    ),
  ];
}

const REVERB_SPRING = 3;

function reverbPage(store: AmpStore): HTMLElement[] {
  const color = 'patch.color.reverb_color';
  const view = (c: ColorKey) => {
    const b = `patch.reverb_${c}`;
    const d = (k: string, label: string) => dial(store, `${b}.${k}`, { label });
    return stack(
      typeLine(select(store, `${b}.type`, { label: 'Type' }), select(store, `${b}.layer_mode`, { label: 'Mode' })),
      row(d('time', 'Time'), d('pre_delay', 'Pre-delay'), d('effect_level', 'Effect level'), d('direct_level', 'Direct level')),
      row(d('low_cut', 'Low cut'), d('high_cut', 'High cut'), d('density', 'Density'), enableWhen(store, d('spring_color', 'Spring color'), `${b}.type`, (v) => v === REVERB_SPRING)),
    );
  };
  return [block(store, 'REVERB', 'teal', [variationLine(store, color, 'Reverb'), switcher(store, color, (v) => view(colorOf(v)))], { sw: 'patch.sw.reverb_sw', grow: 1 })];
}

function soloPage(store: AmpStore): HTMLElement[] {
  const e = 'patch.solo_eq';
  const sd = 'patch.solo_delay';
  const d = (path: string, label: string) => dial(store, path, { label, size: 56 });
  return [
    narrow(block(store, 'SOLO', 'brown', [row(d('patch.solo.effect_level', 'Level'))], { sw: 'patch.solo.sw' })),
    block(store, 'SOLO EQ', 'green', [
      typeLine(select(store, `${e}.position`, { label: 'Position' })),
      row(d(`${e}.low_gain`, 'Low gain'), d(`${e}.mid_gain`, 'Mid gain'), d(`${e}.high_gain`, 'High gain'), d(`${e}.level`, 'Level')),
      row(d(`${e}.low_cut`, 'Low cut'), d(`${e}.mid_freq`, 'Mid freq'), d(`${e}.mid_q`, 'Mid Q'), d(`${e}.high_cut`, 'High cut')),
    ], { sw: `${e}.sw`, grow: 2 }),
    block(store, 'SOLO DELAY', 'grey', [
      row(d(`${sd}.time`, 'Time'), d(`${sd}.feedback`, 'Feedback'), d(`${sd}.effect_level`, 'Effect level'), d(`${sd}.direct_level`, 'Direct level')),
      row(d(`${sd}.filter`, 'Filter'), d(`${sd}.high_cut`, 'High cut'), toggle(store, `${sd}.carryover`, { label: 'CARRYOVER', color: 'amber' })),
      row(toggle(store, `${sd}.mod_sw`, { label: 'MOD', color: 'amber' }), d(`${sd}.mod_rate`, 'Mod rate'), d(`${sd}.mod_depth`, 'Mod depth')),
    ], { sw: `${sd}.sw`, grow: 2 }),
  ];
}

function contourPage(store: AmpStore): HTMLElement[] {
  const blocks = [
    narrow(block(store, 'CONTOUR', 'brown', [
      choiceButtons(store, ['OFF', '1', '2', '3'].map((label, i) => ({ label, values: { 'patch.contour.knob': i } })), { label: 'Contour' }),
      el('p', 'note', 'Picks which of the three contours below is on.'),
    ])),
  ];
  for (const n of [1, 2, 3]) {
    const b = `patch.contour_${n}`;
    const blk = block(store, `CONTOUR ${n}`, 'green', [row(dial(store, `${b}.type`, { label: 'Type' }), dial(store, `${b}.freq_shift`, { label: 'Freq shift' }))]);
    store.watch('patch.contour.knob', (v) => blk.classList.toggle('off', Number(v) !== n));
    blocks.push(blk);
  }
  return blocks;
}

function pedalFxPage(store: AmpStore): HTMLElement[] {
  const c = 'patch.pedal_fx';
  const p = 'patch.pedal_fx_detail';
  const d = (k: string, label: string) => control(store, `${p}.${k}`, label);
  const views = [
    () => stack(row(d('pedalwah_wah_type', 'Wah type')), row(d('pedalwah_pedal_position', 'Pedal position'), d('pedalwah_pedal_min', 'Pedal min'), d('pedalwah_pedal_max', 'Pedal max'), d('pedalwah_effect_level', 'Effect level'), d('pedalwah_direct_mix', 'Direct mix'))),
    () => row(d('bend_pitch', 'Pitch'), d('bend_pedal_pos', 'Pedal position'), d('bend_effect_level', 'Effect level'), d('bend_direct_mix', 'Direct mix')),
    () => row(d('ewah_pedal_pos', 'Pedal position'), d('ewah_pedal_min', 'Pedal min'), d('ewah_pedal_max', 'Pedal max'), d('ewah_effect_level', 'Effect level'), d('ewah_direct_mix', 'Direct mix')),
  ];
  return [
    block(store, 'PEDAL FX', 'brown', [
      typeLine(select(store, `${c}.type`, { label: 'Type' }), select(store, `${c}.position`, { label: 'Position' })),
      switcher(store, `${c}.type`, (v) => (views[v] ?? views[0])()),
    ], { sw: `${c}.sw`, grow: 1 }),
  ];
}

function eqPage(store: AmpStore, n: 1 | 2): HTMLElement[] {
  const e = `patch.eq${n}`;
  return [
    block(store, n === 1 ? 'EQ' : 'EQ2', 'green', [
      typeLine(select(store, `${e}.type`, { label: 'Type' }), select(store, `${e}.position`, { label: 'Position' })),
      switcher(store, `${e}.type`, (v) => (v === 1 ? graphicEq(store, `${e}_ge10`) : parametricEq(store, `${e}_peq`))),
    ], { sw: `${e}.sw`, grow: 1 }),
  ];
}

function nsPage(store: AmpStore): HTMLElement[] {
  const d = (k: string, label: string) => dial(store, `patch.ns.${k}`, { label });
  return [narrow(block(store, 'NOISE SUPPRESSOR', 'green', [row(d('threshold', 'Threshold'), d('release', 'Release'))], { sw: 'patch.ns.sw' }))];
}

function sendReturnPage(store: AmpStore): HTMLElement[] {
  const s = 'patch.send_return';
  const d = (k: string, label: string) => dial(store, `${s}.${k}`, { label });
  return [
    block(store, 'SEND/RETURN', 'slate', [
      typeLine(select(store, `${s}.position`, { label: 'Position' }), select(store, `${s}.mode`, { label: 'Mode' })),
      row(d('send_level', 'Send level'), d('return_level', 'Return level')),
    ], { sw: `${s}.sw` }),
  ];
}

// ------------------------------------------------------------- assign

/** Assign keys of the effect types, in the amp's order (KNOBS / EXP PEDAL detail blocks). */
function assignKeyFor(group: 'booster' | 'mod' | 'fx' | 'delay' | 'delay2' | 'reverb', fxType: number): string {
  if (group === 'booster') return 'booster';
  if (group === 'delay' || group === 'delay2') return 'delay';
  if (group === 'reverb') return 'reverb';
  return [
    'twah', 'auto_wah', 'pedal_wah', 'comp', 'limiter', 'geq', 'peq', 'guitarsim', 'slowgear', 'wavesynth', 'octave', 'pitchshifter',
    'harmonist', 'acprocessor', 'phaser', 'flanger', 'tremolo', 'rotary', 'univ', 'slicer', 'vibrato', 'ringmod', 'humanizer', 'chorus',
    'acguitarsim', 'phase90e', 'flanger117e', 'wah95e', 'dc30', 'heavyoct', 'pedalbend',
  ][fxType];
}

/** Function, then target/min/max for the effect the pedal controls (by its current type). */
function pedalAssign(store: AmpStore, title: string, func: string, detail: string, min: string, max: string): HTMLElement {
  const groups = [null, null, null, null, 'booster', 'mod', 'fx', 'delay', 'delay2', 'reverb'] as const;
  const view = (f: number) => {
    const group = groups[f];
    if (!group) return el('p', 'note', 'No further settings for this function.');
    const color = colorOf(store.getNumber(`patch.color.${group === 'delay2' ? 'reverb' : group}_color`));
    const typePath = group === 'mod' || group === 'fx' ? `patch.${group}_${color}.type` : null;
    const key = assignKeyFor(group, typePath ? store.getNumber(typePath) : 0);
    const mm = (b: string) => (LEAVES.get(b)!.params.some((p) => p.key === key) ? key : key.replace('_', ''));
    return stack(
      el('p', 'note', `Settings for the ${group.toUpperCase()} effect as it is now (${key.replace(/_/g, ' ').toUpperCase()}).`),
      row(field(store, `${detail}.${key}`, { label: 'Target' }), field(store, `${min}.${mm(min)}`, { label: 'Min' }), field(store, `${max}.${mm(max)}`, { label: 'Max' })),
    );
  };
  return block(store, title, 'slate', [typeLine(select(store, func, { label: 'Function' })), switcher(store, func, view)], { grow: 1 });
}

function assignPage(store: AmpStore): HTMLElement[] {
  const a = 'patch.assign';
  const knobKeys = LEAVES.get(`${a}_knobs`)!.params.map((p) => p.key);
  const knobGrid = el('div', 'assign-grid');
  knobGrid.append(...knobKeys.map((k) => field(store, `${a}_knobs.${k}`, { label: k.replace(/_/g, ' ').toUpperCase() })));
  const gafc = (n: 1 | 2) => {
    const fs = `${a}_gafcfs_${n}`;
    return stack(
      row(select(store, `${fs}.fs1`, { label: 'FS1' }), select(store, `${fs}.fs2`, { label: 'FS2' }), select(store, `${fs}.fs3`, { label: 'FS3' })),
      row(...[1, 2, 3].map((e) => select(store, `${a}_gafcexppdl${e}_func_${n}.function`, { label: `EXP${e}` }))),
    );
  };
  return [
    pedalAssign(store, 'EXP PEDAL', `${a}_exppdl_func.function`, `${a}_exppdl_detail`, `${a}_exppdl_min`, `${a}_exppdl_max`),
    narrow(block(store, 'FOOTSWITCH', 'slate', [row(select(store, `${a}_fs.fs1_tip`, { label: 'Tip' }), select(store, `${a}_fs.fs1_ring`, { label: 'Ring' }))])),
    block(store, 'GA-FC', 'slate', [gafc(1)]),
    block(store, 'GA-FC EXPAND', 'slate', [gafc(2)]),
    block(store, 'KNOB ASSIGN', 'grey', [el('p', 'note', 'Which setting each effect knob controls, per effect type.'), knobGrid], { grow: 3 }),
  ];
}

// ------------------------------------------------------------- system

function menuPage(store: AmpStore): HTMLElement[] {
  const s = 'system';
  const d = (path: string, label: string) => dial(store, `${s}.${path}`, { label });
  const lineCustom = (n: 1 | 2) => {
    const b = `lineout_${n}`;
    const sub = el('div', 'subsection');
    sub.append(
      el('h3', 'subsection-title', `M${n}`),
      typeLine(select(store, `${s}.${b}.mic_type`, { label: 'Mic' })),
      row(d(`${b}.mic_distance`, 'Distance'), d(`${b}.mic_position`, 'Position'), d(`${b}.ambience_pre_delay`, 'Ambience pre-delay'), d(`${b}.ambience_level`, 'Ambience level')),
    );
    return sub;
  };
  const globalEq = (n: number) => {
    const each = `${s}.global_each_${n + 1}`;
    return stack(
      typeLine(select(store, `${each}.type`, { label: 'Type' }), select(store, `${each}.position`, { label: 'Position' })),
      switcher(store, `${each}.type`, (v) => (v === 1 ? graphicEq(store, `${s}.global_ge10_${n + 1}`) : parametricEq(store, `${s}.global_peq_${n + 1}`))),
    );
  };
  const cc = LEAVES.get('system.midi_cc')!.params.map((p) => p.key);
  const pc = LEAVES.get('system.midi_pc')!.params.map((p) => p.key);
  const grid = (keys: string[], base: string) => {
    const g = el('div', 'assign-grid');
    g.append(...keys.map((k) => (displayFor(`${base}.${k}`).options ? select(store, `${base}.${k}`, { label: k.replace(/_/g, ' ').toUpperCase() }) : field(store, `${base}.${k}`, { label: k.toUpperCase() }))));
    return g;
  };
  return [
    block(store, 'LINE OUT', 'slate', [
      typeLine(toggle(store, `${s}.lineout.sw`, { label: 'CUSTOM', color: 'amber' }), select(store, `${s}.lineout.select`, { label: 'Select' }), select(store, `${s}.lineout.lineout_airfeel_mode`, { label: 'Air feel' })),
      lineCustom(1),
      lineCustom(2),
    ], { grow: 2 }),
    block(store, 'POWER AMP IN', 'slate', [row(d('power_amp_in.hpf_type', 'Cab EQ'), d('power_amp_in.frequency', 'Freq'), d('power_amp_in.level', 'Level'))]),
    narrow(block(store, 'POWER CONTROL', 'brown', [row(d('power_control.half_power_adjust', 'Half power'))])),
    block(store, 'GLOBAL EQ', 'green', [
      typeLine(select(store, `${s}.global_eq.global_eq_select`, { label: 'Setting' })),
      switcher(store, `${s}.global_eq.global_eq_select`, globalEq),
    ], { sw: `${s}.global_eq.global_eq_sw`, grow: 3 }),
    block(store, 'USB', 'slate', [
      row(d('usb.input_level', 'Input level'), d('usb.out_lev', 'Out level'), d('usb.mix_lev', 'Mix level'), d('usb.2_out_lev', 'Dry out level')),
      row(toggle(store, `${s}.usb.loopback`, { label: 'LOOP BACK', color: 'amber' }), toggle(store, `${s}.common.stereoexpand_sw`, { label: 'STEREO EXPAND', color: 'amber' })),
    ], { grow: 2 }),
    block(store, 'GA-FC', 'slate', [
      row(...['sw1', 'sw2', 'sw3', 'sw4', 'panel'].map((k) => select(store, `${s}.gafc.${k}_function`, { label: k === 'panel' ? 'Panel' : k.toUpperCase() }))),
    ], { grow: 2 }),
    block(store, 'MIDI', 'slate', [
      typeLine(select(store, `${s}.midi.channel`, { label: 'Channel' })),
      el('h3', 'subsection-title', 'CONTROL CHANGE'),
      grid(cc, `${s}.midi_cc`),
      el('h3', 'subsection-title', 'PROGRAM CHANGE'),
      grid(pc, `${s}.midi_pc`),
    ], { grow: 3 }),
  ];
}

// ------------------------------------------------------------- app

const PAGE_ROWS: [Page, string][][] = [
  [['booster', 'BOOSTER'], ['mod', 'MOD'], ['fx', 'FX'], ['delay', 'DELAY'], ['delay2', 'DELAY2'], ['reverb', 'REVERB'], ['solo', 'SOLO'], ['contour', 'CONTOUR']],
  [['pedalfx', 'PEDAL FX'], ['eq', 'EQ'], ['eq2', 'EQ2'], ['ns', 'NS'], ['sr', 'SEND/RETURN'], ['assign', 'ASSIGN']],
];

function pageContent(store: AmpStore, page: Page): HTMLElement[] {
  switch (page) {
    case 'booster': return boosterPage(store);
    case 'mod': return modFxPage(store, 'mod');
    case 'fx': return modFxPage(store, 'fx');
    case 'delay': return delayPage(store, 'delay');
    case 'delay2': return delayPage(store, 'delay2');
    case 'reverb': return reverbPage(store);
    case 'solo': return soloPage(store);
    case 'contour': return contourPage(store);
    case 'pedalfx': return pedalFxPage(store);
    case 'eq': return eqPage(store, 1);
    case 'eq2': return eqPage(store, 2);
    case 'ns': return nsPage(store);
    case 'sr': return sendReturnPage(store);
    case 'assign': return assignPage(store);
    case 'menu': return menuPage(store);
  }
}

export function mountApp(root: HTMLElement, store: AmpStore): void {
  // Shared SVG gradient for knob highlights.
  root.insertAdjacentHTML(
    'beforeend',
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
       <radialGradient id="knob-shine" cx="35%" cy="30%" r="70%">
         <stop offset="0%" stop-color="#fff" stop-opacity="0.55"/>
         <stop offset="45%" stop-color="#fff" stop-opacity="0.08"/>
         <stop offset="100%" stop-color="#000" stop-opacity="0.18"/>
       </radialGradient></defs></svg>`,
  );

  let page: Page = 'booster';

  // ---- app bar: title, connection, menu
  const appbar = el('header', 'appbar');
  const title = el('div', 'app-title', 'KATANA EDITOR');
  const status = el('div', 'status');
  const statusText = el('span');
  status.append(el('span', 'dot'), statusText);
  const connectBtn = el('button', 'btn primary', 'Connect');
  connectBtn.type = 'button';
  connectBtn.addEventListener('click', async () => {
    if (store.status.state === 'connected') await store.disconnect();
    else await store.connect(() => openWebMidi()).catch(() => undefined);
  });
  store.onStatus((s) => {
    status.className = `status ${s.state}`;
    statusText.textContent =
      s.state === 'connected' ? `${s.model} · firmware ${s.firmware}`
      : s.state === 'connecting' ? 'Connecting…'
      : s.state === 'error' ? s.message
      : 'Offline · editing defaults';
    connectBtn.textContent = s.state === 'connected' ? 'Disconnect' : 'Connect';
    connectBtn.disabled = s.state === 'connecting';
  });
  const menuBtn = el('button', 'btn menu-btn', 'MENU');
  menuBtn.type = 'button';
  menuBtn.title = 'System settings';
  menuBtn.addEventListener('click', () => go(page === 'menu' ? 'booster' : 'menu'));
  const backupBtn = el('button', 'btn', 'Backup');
  const restoreBtn = el('button', 'btn', 'Restore');
  backupBtn.type = restoreBtn.type = 'button';
  backupBtn.title = 'Save every setting on the amp to a file';
  restoreBtn.title = 'Put settings back from a backup file or a recent snapshot';
  backupBtn.addEventListener('click', () => void openBackupDialog(store));
  restoreBtn.addEventListener('click', () => void openRestoreDialog(store));
  store.onStatus((st) => (backupBtn.disabled = restoreBtn.disabled = st.state !== 'connected'));
  const snapNote = el('span', 'snap-note');
  autoSnapshot(store, (msg) => (snapNote.textContent = msg));
  appbar.append(title, connectBtn, status, snapNote, el('div', 'spacer'), backupBtn, restoreBtn, menuBtn);

  // ---- patch bar: name · write · compare · A/B
  const patchbar = el('div', 'patchbar');
  const writeBtn = el('button', 'btn write-btn', 'WRITE');
  writeBtn.type = 'button';
  writeBtn.title = 'Name the current sound and store it as one of the amp’s patches';
  writeBtn.addEventListener('click', () => void openWriteDialog(store));
  store.onStatus((st) => (writeBtn.disabled = st.state !== 'connected'));
  const library = new PatchLibrary();
  const compareBtn = el('button', 'btn compare-btn', 'COMPARE');
  compareBtn.type = 'button';
  compareBtn.title = 'See how the current sound differs from its saved version';
  compareBtn.addEventListener('click', () => void openCompareDialog(store, library));
  const abBtn = el('button', 'btn ab-btn', 'A/B');
  abBtn.type = 'button';
  const abMsg = el('span', 'ab-msg');
  abMsg.setAttribute('role', 'status');
  let abMsgTimer: ReturnType<typeof setTimeout> | undefined;
  const showAbMsg = (text: string) => {
    abMsg.textContent = text;
    clearTimeout(abMsgTimer);
    abMsgTimer = setTimeout(() => (abMsg.textContent = ''), 8000);
  };
  store.onNotice(showAbMsg);
  const edited = el('span', 'edited-badge', 'EDITED');
  edited.title = 'The current sound has changes not saved to the amp or the library';
  store.onDirty((d) => (edited.hidden = !d));
  const nameInput = nameField(store, 'patch.common.name');
  patchbar.append(nameInput, edited, writeBtn, compareBtn, abBtn, abMsg);

  // ---- page tabs (two rows, as on the amp's editor)
  const tabs = el('nav', 'page-tabs');
  tabs.setAttribute('role', 'tablist');
  const pageButtons: [Page, HTMLButtonElement][] = [];
  for (const defs of PAGE_ROWS) {
    const seg = el('div', 'segmented');
    for (const [id, label] of defs) {
      const b = el('button', 'seg', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => go(id));
      seg.append(b);
      pageButtons.push([id, b]);
    }
    tabs.append(seg);
  }

  const panelHost = el('div', 'panel-host');
  const body = el('main', 'body');

  const go = (p: Page) => {
    page = p;
    render();
  };

  const render = () => {
    for (const [id, b] of pageButtons) {
      b.setAttribute('aria-selected', String(id === page));
      b.classList.toggle('active', id === page);
    }
    menuBtn.classList.toggle('active', page === 'menu');
    tabs.hidden = page === 'menu';
    panelHost.hidden = page === 'menu';
    const pageEl = el('div', 'page');
    pageEl.setAttribute('role', 'tabpanel');
    pageEl.append(...pageContent(store, page));
    if (page === 'menu') body.replaceChildren(el('h1', 'menu-title', 'SYSTEM SETTINGS'), pageEl);
    else body.replaceChildren(pageEl);
  };

  panelHost.append(frontPanel(store, go));
  const workspace = el('div', 'workspace');
  const main = el('div', 'main');
  main.append(patchbar, panelHost, tabs, body);
  const sidebar = slotSidebar(store);
  sidebar.append(librarySection(store, library));
  workspace.append(sidebar, main);

  // A/B: a plain toggle between the edits and the saved version. The button shows which one is playing.
  let abBusy = false;
  const refreshAb = () => {
    const listening = store.abListening;
    abBtn.disabled = abBusy || store.status.state !== 'connected';
    abBtn.classList.toggle('active', listening);
    abBtn.textContent = abBusy ? '…' : listening ? 'A · SAVED' : 'A/B';
    abBtn.title = listening
      ? `Playing the saved version (${store.baseline?.label ?? ''}). Click for your edits; touching any control also brings them back.`
      : 'Hear the saved version of this sound; click again for your edits';
  };
  abBtn.addEventListener('click', async () => {
    if (abBusy) return;
    abBusy = true;
    refreshAb();
    try {
      await store.abToggle();
    } catch (e) {
      showAbMsg(`A/B: ${(e as Error).message}${store.abListening ? ' Still on the saved version; click A/B to try again.' : ''}`);
    } finally {
      abBusy = false;
      refreshAb();
    }
  });
  store.onAb(refreshAb);
  store.onStatus(refreshAb);

  render();
  root.append(appbar, workspace);
}
