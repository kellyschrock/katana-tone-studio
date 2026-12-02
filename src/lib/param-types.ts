/** Shapes of the parameter table (see params-data.ts, generated). */

import type { Kind } from './protocol';

export type Value = number | string;

export interface Param {
  /** Offset inside its block, wire form. */
  readonly offset: number;
  readonly key: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly init: Value;
  /** Stored ("raw") value = displayed value + ofs. */
  readonly ofs: number;
  readonly kind: Kind;
}

export interface Block {
  readonly key: string;
  readonly offset: number;
  readonly items: readonly (Param | Block)[];
  /** false: the amp ignores RQ1 for this block (write-only). */
  readonly readable: boolean;
}

export const isParam = (x: Param | Block): x is Param => 'label' in x;

export function P(
  offset: number,
  key: string,
  label: string,
  min: number,
  max: number,
  init: Value,
  ofs = 0,
  kind: Kind = 'int1',
): Param {
  return { offset, key, label, min, max, init, ofs, kind };
}

export function B(key: string, offset: number, items: readonly (Param | Block)[], readable = true): Block {
  return { key, offset, items, readable };
}
