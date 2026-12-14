/**
 * Strict binary encoding: big-endian integers, fixed-size fields, explicit lengths.
 * Every reader call checks bounds; a decoder must end with `reader.end()` so that trailing bytes are refused.
 */
import { SyncFormatError } from './errors';

export const EMPTY = new Uint8Array(0);

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function checkInteger(value: number, max: number): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new SyncFormatError('value', `integer out of range: ${value}`);
  }
}

export function u8(value: number): Uint8Array {
  checkInteger(value, 0xff);
  return Uint8Array.of(value);
}

export function u16(value: number): Uint8Array {
  checkInteger(value, 0xffff);
  return Uint8Array.of(value >>> 8, value & 0xff);
}

export function u32(value: number): Uint8Array {
  checkInteger(value, 0xffffffff);
  return Uint8Array.of(value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

/** 64-bit unsigned integer, limited to Number.MAX_SAFE_INTEGER. */
export function u64(value: number): Uint8Array {
  checkInteger(value, Number.MAX_SAFE_INTEGER);
  return concatBytes(u32(Math.floor(value / 2 ** 32)), u32(value % 2 ** 32));
}

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Comparison whose duration does not depend on where the first difference is. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export const isZero = (bytes: Uint8Array): boolean => bytes.every(byte => byte === 0);

export function checkLength(bytes: Uint8Array, length: number, what: string): Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) {
    throw new SyncFormatError('size', `${what} must be ${length} bytes`);
  }
  return bytes;
}

export class ByteReader {
  private offset = 0;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.data.length - this.offset;
  }

  bytes(length: number): Uint8Array {
    if (length < 0 || length > this.remaining) throw new SyncFormatError('truncated');
    const out = this.data.slice(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }

  u8(): number {
    return this.bytes(1)[0];
  }

  u16(): number {
    const b = this.bytes(2);
    return b[0] * 0x100 + b[1];
  }

  u32(): number {
    const b = this.bytes(4);
    return ((b[0] * 0x100 + b[1]) * 0x100 + b[2]) * 0x100 + b[3];
  }

  u64(): number {
    const high = this.u32();
    const low = this.u32();
    const value = high * 2 ** 32 + low;
    if (value > Number.MAX_SAFE_INTEGER) throw new SyncFormatError('value', 'integer too large');
    return value;
  }

  /** Bytes already read, from `start` to the current position. */
  consumedSince(start: number): Uint8Array {
    return this.data.slice(start, this.offset);
  }

  end(): void {
    if (this.remaining !== 0) throw new SyncFormatError('trailing');
  }
}
