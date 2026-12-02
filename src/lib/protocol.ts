/**
 * Roland SysEx framing for the BOSS Katana Gen 3.
 *
 * Addresses on the wire are four 7-bit bytes ("wire" form, e.g. 0x60000400).
 * Arithmetic on addresses must be done on the packed 28-bit integer ("linear"
 * form), otherwise adding offsets can carry into bit 7 of a byte.
 *
 * SysEx arrays in this module exclude the F0/F7 framing bytes unless a name
 * says otherwise.
 */

export const ROLAND_ID = 0x41;
/** Katana Gen 3: a three-byte model ID (the Nextone used four). */
export const MODEL_ID = [0x01, 0x05, 0x07] as const;
/** Index of the command byte in a message without F0/F7: 41 dev m m m cmd. */
const CMD_INDEX = 2 + MODEL_ID.length;
export const CMD_RQ1 = 0x11;
export const CMD_DT1 = 0x12;

/** Universal non-realtime identity request. */
export const IDENTITY_REQUEST = [0x7e, 0x7f, 0x06, 0x01] as const;

/**
 * Editor handshake (wire addresses). Read the level, set mode = 1, then read
 * the revision; the revision only answers once the mode is on. With the mode
 * on, the amp sends a DT1 for every front-panel change. Set it back to 0 on
 * disconnect.
 */
export const EDITOR_COMM_LEVEL = 0x7f000000;
export const EDITOR_COMM_MODE = 0x7f000001;
export const EDITOR_COMM_REVISION = 0x7f000003;
/** Communication level this library was written against. */
export const SUPPORTED_COMM_LEVEL = 1;

/**
 * Store the current patch into patch number N (0 = PANEL, 1-4 = A:CH1-4,
 * 5-8 = B:CH1-4): DT1 of [0, N]. The amp acknowledges with a DT1 for the
 * same address.
 */
export const CMD_PATCH_WRITE = 0x7f000104;
/** Select patch number N: DT1 of [0, N] (7-bit, so N fits the second byte). */
export const CMD_PATCH_SELECT = 0x7f000100;
/** The selected patch number (SETUP area); the amp reports changes here. */
export const SETUP_PATCH_NUMBER = 0x00000000;
/** Mute the output during a preview/export: DT1 of [1]. */
export const CMD_PREVIEW_MUTE = 0x7f010109;
/**
 * The official editor sends this after a write is acknowledged: [0x40, N]
 * (export patch N, then unmute). The amp acknowledges with a DT1 here.
 */
export const CMD_EXPORT = 0x7f01010a;
/** GA-FC foot controller type (read only). */
export const CMD_GAFC_TYPE = 0x7f010202;

/** Identity reply: model codes of the Katana Gen 3 family (byte 9 without F0). */
export const MODEL_CODES: Record<number, string> = {
  0x05: 'KATANA-50 Gen 3',
  0x06: 'KATANA-100 Gen 3',
  0x07: 'KATANA-100/212 Gen 3',
  0x08: 'KATANA-HEAD Gen 3',
  0x09: 'KATANA Artist Gen 3',
  0x0a: 'KATANA-50 EX Gen 3',
  0x0b: 'KATANA Artist HEAD Gen 3',
};

/**
 * int1: one 7-bit byte. int2: two 7-bit bytes. nib2/nib4: a value split into
 * 4-bit nibbles, one per byte, most significant first. ascii16: 16 characters.
 */
export type Kind = 'int1' | 'int2' | 'nib2' | 'nib4' | 'ascii16';

export const KIND_BYTES: Record<Kind, number> = { int1: 1, int2: 2, nib2: 2, nib4: 4, ascii16: 16 };

export class ProtocolError extends Error {
  override name = 'ProtocolError';
}

/** 0x60000400 (four 7-bit bytes) -> packed 28-bit integer. */
export function toLinear(wire: number): number {
  return (
    (((wire >>> 24) & 0x7f) << 21) |
    (((wire >>> 16) & 0x7f) << 14) |
    (((wire >>> 8) & 0x7f) << 7) |
    (wire & 0x7f)
  );
}

/** Packed 28-bit integer -> four 7-bit bytes as one number. */
export function toWire(linear: number): number {
  if (!Number.isInteger(linear) || linear < 0 || linear >= 1 << 28) {
    throw new RangeError(`address out of range: ${linear}`);
  }
  return (
    ((((linear >>> 21) & 0x7f) << 24) |
      (((linear >>> 14) & 0x7f) << 16) |
      (((linear >>> 7) & 0x7f) << 8) |
      (linear & 0x7f)) >>>
    0
  );
}

/** Packed integer -> four 7-bit bytes, MSB first. */
export function sevenBitBytes(linear: number): number[] {
  const w = toWire(linear);
  return [(w >>> 24) & 0x7f, (w >>> 16) & 0x7f, (w >>> 8) & 0x7f, w & 0x7f];
}

/** Four 7-bit bytes, MSB first -> packed integer. */
export function fromSevenBitBytes(b: ArrayLike<number>): number {
  return (b[0] << 21) | (b[1] << 14) | (b[2] << 7) | b[3];
}

export function checksum(data: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return (128 - (sum % 128)) % 128;
}

/** RQ1: request `size` bytes at linear `addr`. */
export function buildRq1(deviceId: number, addr: number, size: number): number[] {
  const body = [...sevenBitBytes(addr), ...sevenBitBytes(size)];
  return [ROLAND_ID, deviceId, ...MODEL_ID, CMD_RQ1, ...body, checksum(body)];
}

/** DT1: write `data` bytes at linear `addr`. */
export function buildDt1(deviceId: number, addr: number, data: ArrayLike<number>): number[] {
  const bytes = Array.from(data);
  if (bytes.some((x) => !Number.isInteger(x) || x < 0 || x > 0x7f)) {
    throw new RangeError(`data bytes must be 7-bit: ${bytes}`);
  }
  const body = [...sevenBitBytes(addr), ...bytes];
  return [ROLAND_ID, deviceId, ...MODEL_ID, CMD_DT1, ...body, checksum(body)];
}

function isCommand(msg: ArrayLike<number>, cmd: number): boolean {
  if (msg.length < CMD_INDEX + 6 || msg[0] !== ROLAND_ID || msg[CMD_INDEX] !== cmd) return false;
  for (let i = 0; i < MODEL_ID.length; i++) if (msg[2 + i] !== MODEL_ID[i]) return false;
  return true;
}

export function isDt1(msg: ArrayLike<number>): boolean {
  return isCommand(msg, CMD_DT1);
}

export function isRq1(msg: ArrayLike<number>): boolean {
  return isCommand(msg, CMD_RQ1);
}

/** Address and remaining body of an RQ1 or DT1 (no checksum check). */
export function splitMessage(msg: ArrayLike<number>): { cmd: number; addr: number; rest: number[] } {
  const m = Array.from(msg);
  const body = m.slice(CMD_INDEX + 1, -1);
  return { cmd: m[CMD_INDEX], addr: fromSevenBitBytes(body), rest: body.slice(4) };
}

/** Parse a DT1 message. Returns the linear address and the data bytes. */
export function parseDt1(msg: ArrayLike<number>, deviceId?: number): { addr: number; data: number[] } {
  const m = Array.from(msg);
  if (m.length < CMD_INDEX + 6) throw new ProtocolError(`message too short: ${hex(m)}`);
  if (!isDt1(m)) throw new ProtocolError('not a Katana DT1 message');
  if (deviceId !== undefined && m[1] !== deviceId) {
    throw new ProtocolError(`device id ${hex([m[1]])} != ${hex([deviceId])}`);
  }
  const body = m.slice(CMD_INDEX + 1, -1);
  if (checksum(body) !== m[m.length - 1]) throw new ProtocolError('checksum mismatch');
  return { addr: fromSevenBitBytes(body), data: body.slice(4) };
}

export interface Identity {
  deviceId: number;
  family: number[];
  member: number[];
  revision: number[];
  /** First revision byte: which Katana Gen 3 model this is (see MODEL_CODES). */
  modelCode: number;
}

/** The identity reply's family bytes for the Katana Gen 3 (as the official editor checks them). */
export const KATANA_FAMILY = [MODEL_ID[MODEL_ID.length - 1], 2 + MODEL_ID.length] as const;

export function isKatanaGen3(id: Identity): boolean {
  return id.family[0] === KATANA_FAMILY[0] && id.family[1] === KATANA_FAMILY[1] && id.modelCode in MODEL_CODES;
}

/** Parse a universal identity reply (7E dev 06 02 41 fam fam mem mem rev*4). */
export function parseIdentityReply(msg: ArrayLike<number>): Identity | null {
  const m = Array.from(msg);
  if (m.length < 13 || m[0] !== 0x7e || m[2] !== 0x06 || m[3] !== 0x02 || m[4] !== ROLAND_ID) {
    return null;
  }
  return { deviceId: m[1], family: m.slice(5, 7), member: m.slice(7, 9), revision: m.slice(9, 13), modelCode: m[9] };
}

export function encodeRaw(raw: number | string, kind: Kind): number[] {
  switch (kind) {
    case 'int1':
      return [Number(raw) & 0x7f];
    case 'int2': {
      const v = Number(raw);
      return [(v >>> 7) & 0x7f, v & 0x7f];
    }
    case 'nib2': {
      const v = Number(raw);
      return [(v >>> 4) & 0x0f, v & 0x0f];
    }
    case 'nib4': {
      const v = Number(raw);
      return [(v >>> 12) & 0x0f, (v >>> 8) & 0x0f, (v >>> 4) & 0x0f, v & 0x0f];
    }
    case 'ascii16': {
      const s = String(raw).slice(0, 16).padEnd(16, ' ');
      const out = Array.from(s, (c) => c.charCodeAt(0));
      if (out.some((c) => c > 0x7f)) throw new RangeError(`non-ASCII characters in ${JSON.stringify(s)}`);
      return out;
    }
  }
}

export function decodeRaw(data: ArrayLike<number>, kind: Kind): number | string {
  if (data.length !== KIND_BYTES[kind]) {
    throw new RangeError(`${kind} needs ${KIND_BYTES[kind]} bytes, got ${data.length}`);
  }
  switch (kind) {
    case 'int1':
      return data[0];
    case 'int2':
      return (data[0] << 7) | data[1];
    case 'nib2':
      return ((data[0] & 0x0f) << 4) | (data[1] & 0x0f);
    case 'nib4':
      return ((data[0] & 0x0f) << 12) | ((data[1] & 0x0f) << 8) | ((data[2] & 0x0f) << 4) | (data[3] & 0x0f);
    case 'ascii16':
      return String.fromCharCode(...Array.from(data));
  }
}

export function hex(data: ArrayLike<number>): string {
  return Array.from(data, (x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
