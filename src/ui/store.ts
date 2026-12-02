/**
 * UI state for the editor: the current value of every parameter, kept in sync
 * with the amp in both directions.
 *
 * - set() updates the UI at once and writes to the amp in the background.
 *   While a knob is being dragged only the latest value per parameter is
 *   sent, so writes never pile up.
 * - Changes the amp reports (front-panel knobs, linked parameters) are applied
 *   unless the user changed that parameter in the last moment, so a remote
 *   echo can't make a control jump back while it is being dragged.
 * - Without an amp it works offline, starting from the default values.
 */

import { Katana, type KatanaOptions, type MidiTransport } from '../lib/device';
import { applyValues, readBlock, SLOTS, slotLabel } from '../lib/backup';
import { type LibraryPatch, loadIntoAmp, WRITABLE_KEYS, writeToSlot as writeLibraryToSlot } from '../lib/library';
import { findLeaves, PARAMS, type Value } from '../lib/params';

export type Status =
  | { state: 'offline' }
  | { state: 'connecting' }
  | { state: 'connected'; model: string; firmware: string }
  | { state: 'error'; message: string };

type Listener = (value: Value) => void;

/** The saved version of the sound being edited, for Compare. Values are keyed relative to the patch block. */
export interface Baseline {
  label: string;
  values: Record<string, Value>;
}

export { SLOTS } from '../lib/backup';
export { PATCH_NAMES as SLOT_LABELS } from '../lib/display';

/** Blocks loaded on connect: the patch being edited, system settings, status and the patch names. */
const LOAD_PREFIXES = ['setup', 'patch', 'system', 'temp', ...SLOTS.map((n) => `slot${n}.common`)];
/** Stored patches by number: 0 = PANEL, 1-4 = A:CH1-4, 5-8 = B:CH1-4. */
export const slotNamePath = (slot: number) => `slot${slot}.common.name`;
const PATCH_NUMBER = 'setup.common.patch_number';
/** Time for the amp to load a patch before we read it back (ms). */
const SLOT_LOAD_MS = 300;
/** Settings compared to tell whether the current sound matches a stored patch (knob positions aren't settings). */
const compared = (values: Record<string, unknown>) => WRITABLE_KEYS.filter((k) => k in values);
/** Ignore amp reports for a parameter this long after the user changed it (ms). */
const LOCAL_HOLD_MS = 400;

export class AmpStore {
  private readonly values = new Map<string, Value>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly statusListeners = new Set<(s: Status) => void>();
  private readonly pending = new Map<string, Value>();
  private readonly lastLocal = new Map<string, number>();
  private flushing: Promise<void> | null = null;
  /** True while an editor operation (load, write, restore) is changing the amp. */
  private busy = false;
  private amp: Katana | null = null;
  private unsubscribeAmp: (() => void) | null = null;
  private _status: Status = { state: 'offline' };
  private _activeSlot: number | null = null;
  private _dirty = false;
  private _baseline: Baseline | null = null;
  /** While A/B is on the saved version: the user's edits, to put back. */
  private abStash: Record<string, Value> | null = null;
  private readonly abListeners = new Set<(listening: boolean) => void>();
  private readonly noticeListeners = new Set<(message: string) => void>();
  private readonly dirtyListeners = new Set<(dirty: boolean) => void>();
  private readonly slotListeners = new Set<(slot: number | null) => void>();

  constructor() {
    for (const [path, ref] of PARAMS) this.values.set(path, ref.param.init);
  }

  // ---- reading

  get(path: string): Value {
    const v = this.values.get(path);
    if (v === undefined) throw new Error(`unknown parameter ${path}`);
    return v;
  }

  getNumber(path: string): number {
    return Number(this.get(path));
  }

  /** Call `cb` now and whenever `path` changes. Returns an unsubscribe function. */
  watch(path: string, cb: Listener): () => void {
    let set = this.listeners.get(path);
    if (!set) this.listeners.set(path, (set = new Set()));
    set.add(cb);
    cb(this.get(path));
    return () => set!.delete(cb);
  }

  get status(): Status {
    return this._status;
  }

  onStatus(cb: (s: Status) => void): () => void {
    this.statusListeners.add(cb);
    cb(this._status);
    return () => this.statusListeners.delete(cb);
  }

  // ---- writing

  /** Set a parameter from the UI. */
  set(path: string, value: Value): void {
    if (this.values.get(path) === value) return;
    if (this.abStash && path.startsWith('patch.')) {
      // Touching a control while hearing the saved version: go back to the edits, then apply the change.
      void this.leaveAb().then(
        () => this.set(path, value),
        (e) => this.notice(`Couldn’t switch back to your edits: ${(e as Error).message}`),
      );
      return;
    }
    this.lastLocal.set(path, performance.now());
    this.apply(path, value);
    if (path.startsWith('patch.')) this.setDirty(true);
    if (this.amp) {
      this.pending.set(path, value);
      this.flushing ??= this.flush();
    }
  }

  /** Resolves when every pending write has been sent. */
  async settled(): Promise<void> {
    while (this.flushing) await this.flushing;
  }

  private async flush(): Promise<void> {
    try {
      while (this.amp && this.pending.size) {
        const [path, value] = this.pending.entries().next().value!;
        this.pending.delete(path);
        try {
          await this.amp.set(path, value);
        } catch (e) {
          this.setStatus({ state: 'error', message: `Writing ${path} failed: ${(e as Error).message}` });
        }
      }
    } finally {
      this.flushing = null;
    }
  }

  private apply(path: string, value: Value) {
    this.values.set(path, value);
    for (const cb of this.listeners.get(path) ?? []) cb(value);
  }

  private setStatus(s: Status) {
    this._status = s;
    for (const cb of this.statusListeners) cb(s);
  }

  // ---- stored patches

  /** The selected patch number (0 = PANEL, 1-8), as the amp reports it; null when offline. */
  get activeSlot(): number | null {
    return this._activeSlot;
  }

  onActiveSlot(cb: (slot: number | null) => void): () => void {
    this.slotListeners.add(cb);
    cb(this._activeSlot);
    return () => this.slotListeners.delete(cb);
  }

  private setActiveSlot(slot: number | null) {
    this._activeSlot = slot;
    for (const cb of this.slotListeners) cb(slot);
  }

  private leavingAb: Promise<void> | null = null;

  /** If A/B is on the saved version, go back to the edits (once, even if asked several times). */
  private leaveAb(): Promise<void> {
    if (!this.abStash) return Promise.resolve();
    this.leavingAb ??= this.abToggle().finally(() => (this.leavingAb = null));
    return this.leavingAb;
  }

  private requireAmp(): Katana {
    if (!this.amp) throw new Error('Connect to the amp first.');
    return this.amp;
  }

  /** Re-read `prefix` from the amp into the store. */
  private async reload(prefix: string) {
    const amp = this.requireAmp();
    for (const leaf of findLeaves(prefix, true)) {
      const vals = await amp.readLeaf(leaf);
      for (const [k, v] of Object.entries(vals)) this.apply(`${leaf.path}.${k}`, v);
    }
  }

  /**
   * Select patch `slot` on the amp. This replaces the patch being edited;
   * unsaved changes to it are lost (ask the user first).
   */
  async selectSlot(slot: number): Promise<void> {
    await this.leaveAb();
    const amp = this.requireAmp();
    await this.settled();
    this.busy = true;
    try {
      await amp.selectPatch(slot);
      this.apply(PATCH_NUMBER, slot);
      await new Promise((r) => setTimeout(r, SLOT_LOAD_MS));
      await this.reload('patch');
    } finally {
      this.busy = false;
    }
    this.setActiveSlot(slot);
    this.setDirty(false);
    this._baseline = { label: this.slotLabel(slot), values: this.temporarySnapshot() };
  }

  /** The amp switched patches itself (a channel button): show the new patch. */
  private async followPatchChange(slot: number) {
    if (this.busy || !this.amp) return;
    this.busy = true;
    try {
      await new Promise((r) => setTimeout(r, SLOT_LOAD_MS));
      await this.reload('patch');
      this.setActiveSlot(slot);
      this.setDirty(false);
      this._baseline = { label: this.slotLabel(slot), values: this.temporarySnapshot() };
    } catch (e) {
      this.notice(`Couldn’t read the new patch: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** Name the patch being edited and store it as patch `slot`. */
  async writeToSlot(slot: number, name: string): Promise<void> {
    await this.leaveAb();
    const amp = this.requireAmp();
    this.set('patch.common.name', name.slice(0, 16).padEnd(16, ' '));
    await this.settled();
    await amp.writePatch(slot);
    await this.reload(`slot${slot}.common`);
    await this.reload('setup');
    this.setActiveSlot(slot);
    this.setDirty(false);
    this._baseline = { label: this.slotLabel(slot), values: this.temporarySnapshot() };
  }

  /**
   * Run `fn` with the amp once pending edits are sent, then reload everything
   * the editor shows (the amp may have changed any of it).
   */
  async withAmp<T>(fn: (amp: Katana) => Promise<T>): Promise<T> {
    const amp = this.requireAmp();
    await this.settled();
    this.busy = true;
    try {
      return await fn(amp);
    } finally {
      try {
        if (this.amp === amp) for (const prefix of LOAD_PREFIXES) await this.reload(prefix);
      } finally {
        this.busy = false;
      }
    }
  }

  /**
   * Run a read-only job with the amp (e.g. a snapshot) without blocking the
   * editor: edits keep going to the amp between its reads.
   */
  async readFromAmp<T>(fn: (amp: Katana) => Promise<T>): Promise<T> {
    return fn(this.requireAmp());
  }

  /**
   * Work out whether the current sound has unsaved changes by comparing it
   * with the selected stored patch (e.g. knobs turned on the amp before
   * connecting show up as unsaved changes).
   */
  private async detectCurrentSlot(amp: Katana) {
    const slot = this.getNumber(PATCH_NUMBER);
    if (!(slot >= 0 && slot <= 8)) {
      this.setActiveSlot(null);
      this.setDirty(true);
      this._baseline = null;
      return;
    }
    const current = await readBlock(amp, 'patch');
    const stored = await readBlock(amp, `slot${slot}`);
    const same = compared(stored).every((k) => current[k] === stored[k]);
    this.setActiveSlot(slot);
    this.setDirty(!same);
    this._baseline = { label: this.slotLabel(slot), values: stored };
  }

  // ---- compare

  /** The saved version of the current sound (the stored or library patch it came from), if known. */
  get baseline(): Baseline | null {
    return this._baseline;
  }

  /** The current sound as the editor shows it, keyed relative to the patch block. */
  temporarySnapshot(): Record<string, Value> {
    const out: Record<string, Value> = {};
    for (const [path, v] of this.values) if (path.startsWith('patch.')) out[path.slice('patch.'.length)] = v;
    return out;
  }

  /** Read a stored patch's values from the amp (keyed relative to the patch block). */
  async readSlot(slot: number): Promise<Record<string, Value>> {
    const amp = this.requireAmp();
    await this.settled();
    return readBlock(amp, `slot${slot}`);
  }

  /** The stored patch whose settings are closest to the current sound. */
  async closestSlot(): Promise<{ slot: number; values: Record<string, Value>; differing: number }> {
    const current = this.temporarySnapshot();
    let best: { slot: number; values: Record<string, Value>; differing: number } | null = null;
    for (const slot of SLOTS) {
      const values = await this.readSlot(slot);
      const differing = WRITABLE_KEYS.filter((k) => current[k] !== values[k]).length;
      if (!best || differing < best.differing) best = { slot, values, differing };
    }
    return best!;
  }

  /** Use `baseline` as the saved version for Compare and A/B. */
  setBaseline(baseline: Baseline): void {
    this._baseline = baseline;
  }

  slotLabel(slot: number): string {
    return `${slotLabel(slot)} “${String(this.get(slotNamePath(slot))).trimEnd()}”`;
  }

  // ---- notices

  /** Messages the UI should show briefly (e.g. a background switch that failed). */
  onNotice(cb: (message: string) => void): () => void {
    this.noticeListeners.add(cb);
    return () => this.noticeListeners.delete(cb);
  }

  private notice(message: string) {
    for (const cb of this.noticeListeners) cb(message);
  }

  // ---- A/B

  /** True while the amp plays the saved version (A) instead of the edits (B). */
  get abListening(): boolean {
    return this.abStash !== null;
  }

  onAb(cb: (listening: boolean) => void): () => void {
    this.abListeners.add(cb);
    cb(this.abListening);
    return () => this.abListeners.delete(cb);
  }

  private setAbStash(stash: Record<string, Value> | null) {
    this.abStash = stash;
    for (const cb of this.abListeners) cb(stash !== null);
  }

  /**
   * Switch the amp between the edits and the saved version. Going to the
   * saved version first reads the edits from the amp, so going back puts
   * them back exactly. Both directions are verified.
   */
  async abToggle(progress?: (m: string) => void): Promise<void> {
    if (this.abStash) {
      const stash = this.abStash;
      await this.withAmp((amp) => applyValues(amp, 'patch', stash, 'Back to your edits', progress));
      this.setAbStash(null);
      return;
    }
    let base = this._baseline;
    if (!base) {
      // No remembered saved version (e.g. the slot was loaded before connecting): use the closest slot.
      if (!this.amp) throw new Error('There is no saved version to compare with.');
      const c = await this.closestSlot();
      base = { label: `${this.slotLabel(c.slot)} (closest match)`, values: c.values };
      this._baseline = base;
    }
    let stash: Record<string, Value> = {};
    await this.withAmp(async (amp) => {
      const now = await readBlock(amp, 'patch');
      stash = Object.fromEntries(compared(now).map((k) => [k, now[k]]));
      const saved = Object.fromEntries(compared(base.values).map((k) => [k, base.values[k]]));
      await applyValues(amp, 'patch', saved, 'Saved version', progress);
    });
    this.setAbStash(stash);
  }

  // ---- unsaved changes

  /** True when the current sound has changes not saved to a slot or loaded from the library. */
  get dirty(): boolean {
    return this._dirty;
  }

  onDirty(cb: (dirty: boolean) => void): () => void {
    this.dirtyListeners.add(cb);
    cb(this._dirty);
    return () => this.dirtyListeners.delete(cb);
  }

  /** The current sound was just saved somewhere (e.g. the library): it has no unsaved changes. */
  markSaved(baseline?: Baseline): void {
    this.setDirty(false);
    if (baseline) this._baseline = baseline;
  }

  private setDirty(d: boolean) {
    if (d === this._dirty) return;
    this._dirty = d;
    for (const cb of this.dirtyListeners) cb(d);
  }

  // ---- library

  /** The current sound's values (relative to the patch block), read from the amp if connected. */
  async currentPatchValues(): Promise<Record<string, Value>> {
    if (this.amp) return this.withAmp((amp) => readBlock(amp, 'patch'));
    return this.temporarySnapshot();
  }

  /** Load a library patch into the current sound (on the amp if connected, otherwise just in the editor). */
  async loadLibraryPatch(patch: LibraryPatch, progress?: (m: string) => void): Promise<void> {
    await this.leaveAb();
    if (this.amp) {
      await this.withAmp((amp) => loadIntoAmp(amp, patch, progress));
    } else {
      for (const [k, v] of Object.entries(patch.values)) this.apply(`patch.${k}`, v);
    }
    this.setActiveSlot(null);
    this.setDirty(false);
    this._baseline = { label: `library patch “${patch.name}”`, values: { ...patch.values } };
  }

  /** Load a library patch and store it as patch `slot`. */
  async writeLibraryPatch(patch: LibraryPatch, slot: number, progress?: (m: string) => void): Promise<void> {
    await this.leaveAb();
    await this.withAmp((amp) => writeLibraryToSlot(amp, patch, slot, progress));
    this.apply(PATCH_NUMBER, slot);
    this.setActiveSlot(slot);
    this.setDirty(false);
    this._baseline = { label: this.slotLabel(slot), values: { ...patch.values } };
  }

  // ---- connection

  /** Connect to the amp and load its current settings. */
  async connect(openTransport: () => Promise<MidiTransport>, opts: KatanaOptions = {}): Promise<void> {
    await this.disconnect();
    this.setStatus({ state: 'connecting' });
    try {
      const amp = await Katana.connect(await openTransport(), opts);
      // Apply amp reports, except for parameters the user is moving right now.
      this.unsubscribeAmp = amp.onParamChange((path, value) => {
        if (!this.values.has(path)) return;
        if (path === PATCH_NUMBER) {
          this.apply(path, value);
          if (!this.busy && typeof value === 'number' && value <= 8) void this.followPatchChange(value);
          return;
        }
        const t = this.lastLocal.get(path);
        if (t !== undefined && performance.now() - t < LOCAL_HOLD_MS) return;
        if (this.pending.has(path)) return;
        if (this.abStash && !this.busy && path.startsWith('patch.')) {
          // A knob turned on the amp while hearing the saved version: that's editing,
          // so go back to the edits and keep the knob's new value.
          void this.leaveAb().then(
            () => this.set(path, value),
            (e) => this.notice(`Couldn’t switch back to your edits: ${(e as Error).message}`),
          );
          return;
        }
        this.apply(path, value);
        if (path.startsWith('patch.') && !path.startsWith('patch.knob_') && !this.busy) this.setDirty(true);
      });
      for (const prefix of LOAD_PREFIXES) {
        for (const leaf of findLeaves(prefix, true)) {
          const vals = await amp.readLeaf(leaf);
          for (const [k, v] of Object.entries(vals)) this.apply(`${leaf.path}.${k}`, v);
        }
      }
      this.amp = amp;
      await this.detectCurrentSlot(amp);
      const rev = amp.identity?.revision ?? [];
      this.setStatus({ state: 'connected', model: amp.model, firmware: rev.map((b) => b.toString(16).padStart(2, '0')).join(' ') });
    } catch (e) {
      this.unsubscribeAmp?.();
      this.unsubscribeAmp = null;
      this.setStatus({ state: 'error', message: (e as Error).message });
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    const amp = this.amp;
    if (!amp) return;
    if (this.abStash) {
      try {
        await this.abToggle(); // don't leave the amp on the saved version
      } catch {
        /* disconnecting anyway */
      }
    }
    await this.settled();
    this.amp = null;
    this.unsubscribeAmp?.();
    this.unsubscribeAmp = null;
    await amp.close();
    this.setStatus({ state: 'offline' });
  }
}
