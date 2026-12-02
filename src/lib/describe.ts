/** Human-readable names for patch settings, e.g. for listing differences. */

import { getParam } from './params';

const COLOR: Record<string, string> = { green: 'Green', red: 'Red', yellow: 'Yellow' };

const FIXED: Record<string, string> = {
  common: 'Patch',
  other: 'Chain & cabinet',
  color: 'Effect colours',
  amp: 'Amp',
  sw: 'Effect switches',
  solo: 'Solo',
  solo_eq: 'Solo · EQ',
  solo_delay: 'Solo · Delay',
  contour: 'Contour',
  pedal_fx: 'Pedal FX',
  pedal_fx_detail: 'Pedal FX',
  eq1: 'EQ',
  eq1_peq: 'EQ · Parametric',
  eq1_ge10: 'EQ · GE-10',
  eq2: 'EQ2',
  eq2_peq: 'EQ2 · Parametric',
  eq2_ge10: 'EQ2 · GE-10',
  ns: 'Noise suppressor',
  send_return: 'Send/Return',
  assign_knobs: 'Assign · Knobs',
  assign_fs: 'Assign · Footswitch',
  knob_readonly: 'Knob positions',
  knob_solo_delay_readonly: 'Knob positions',
};

/** Section heading for a leaf block path relative to a patch (e.g. "booster_red"). */
export function sectionName(block: string): string {
  if (FIXED[block]) return FIXED[block];
  const fx = block.match(/^(booster|mod|fx|delay2?|reverb)_(green|red|yellow)(_detail)?$/);
  if (fx) {
    const name = { booster: 'Booster', mod: 'Mod', fx: 'FX', delay: 'Delay', delay2: 'Delay2', reverb: 'Reverb' }[fx[1]];
    return `${name} · ${COLOR[fx[2]]}`;
  }
  const contour = block.match(/^contour_(\d)$/);
  if (contour) return `Contour ${contour[1]}`;
  if (block.startsWith('assign_')) return 'Assign · ' + block.slice(7).replace(/_/g, ' ').toUpperCase();
  return block;
}

const sentence = (s: string) => {
  const t = s.toLowerCase().replace(/\b(eq|geq|peq|ns|sde|usb|fx|dc30)\b/g, (m) => m.toUpperCase());
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** { section, label } for a setting keyed relative to a patch, e.g. "booster_red.drive". */
export function describeSetting(relKey: string): { section: string; label: string } {
  const i = relKey.lastIndexOf('.');
  const block = relKey.slice(0, i);
  const p = getParam(`patch.${relKey}`).param;
  // Effect detail labels repeat the effect name ("TWAH SENS"); keep them, they help in lists.
  return { section: sectionName(block), label: sentence(p.label) };
}
