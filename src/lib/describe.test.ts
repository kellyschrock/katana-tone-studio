import { describe, expect, it } from 'vitest';
import { describeSetting, sectionName } from './describe';
import { LIBRARY_KEYS } from './library';

describe('describeSetting', () => {
  it('names settings readably', () => {
    expect(describeSetting('eq1_peq.low_gain')).toEqual({ section: 'EQ · Parametric', label: 'Low gain' });
    expect(describeSetting('amp.bass')).toEqual({ section: 'Amp', label: 'Bass' });
    expect(describeSetting('booster_red.drive')).toEqual({ section: 'Booster · Red', label: 'Drive' });
    expect(describeSetting('fx_yellow_detail.twah_sens').section).toBe('FX · Yellow');
    expect(describeSetting('ns.threshold').label).toBe('Threshold');
  });

  it('has a section name for every library setting', () => {
    for (const k of LIBRARY_KEYS) expect(sectionName(k.slice(0, k.lastIndexOf('.'))), k).not.toMatch(/_/);
  });
});
