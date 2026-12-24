// Reads the focus distance a Canon raw file carries, and the BMFF and TIFF
// parsing focusDistance.ts shares for Canon JPEGs and HEIFs.
//
// CR3 is an ISO base media (BMFF) container. The focus distance is in the
// Canon MakerNote, the CMT3 TIFF block inside moov/uuid(85c0b687-…). Only the
// header is read, not the 30MB file. Field offsets follow ExifTool's Canon.pm.

import { read, stat } from "@dr.pogodin/react-native-fs";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";

// Reads `length` bytes at `position`, as one character per byte.
export type SliceReader = ( length: number, position: number ) => Promise<string>;

const CANON_UUID = "85c0b687820f11e08111f4ce462b6a48";

// The header is read in one go; 1MB covers moov on every sample seen (the
// largest was 90KB) with room for bodies that write more.
const HEADER_BYTES = 1024 * 1024;

/* eslint-disable no-bitwise -- reading bytes out of a binary file */
export class Bytes {
  private readonly data: string;

  readonly length: number;

  // Whether anything past the end was asked for, so what was parsed from these
  // bytes can't be trusted when they are only the start of a file
  overran = false;

  constructor( data: string ) {
    this.data = data;
    this.length = data.length;
  }

  u8( offset: number ): number {
    if ( offset >= this.length ) this.overran = true;
    return this.data.charCodeAt( offset ) & 0xff;
  }

  u16be( offset: number ): number {
    return ( this.u8( offset ) << 8 ) | this.u8( offset + 1 );
  }

  u32be( offset: number ): number {
    return ( this.u16be( offset ) * 0x10000 ) + this.u16be( offset + 2 );
  }

  u64be( offset: number ): number {
    return ( this.u32be( offset ) * 0x100000000 ) + this.u32be( offset + 4 );
  }

  u16le( offset: number ): number {
    return this.u8( offset ) | ( this.u8( offset + 1 ) << 8 );
  }

  u32le( offset: number ): number {
    return this.u16le( offset ) + ( this.u16le( offset + 2 ) * 0x10000 );
  }

  text( offset: number, length: number ): string {
    if ( offset + length > this.length ) this.overran = true;
    return this.data.slice( offset, offset + length ).split( "\0" )[0].trim( );
  }

  hex( offset: number, length: number ): string {
    /* eslint-enable no-bitwise */
    let out = "";
    for ( let i = 0; i < length; i += 1 ) {
      out += this.u8( offset + i ).toString( 16 ).padStart( 2, "0" );
    }
    return out;
  }
}

export interface Box {
  type: string;
  start: number; // payload start
  end: number; // box end
}

export function boxes( bytes: Bytes, start: number, end: number ): Box[] {
  const out: Box[] = [];
  let pos = start;
  while ( pos + 8 <= end ) {
    let size = bytes.u32be( pos );
    const type = bytes.text( pos + 4, 4 );
    let header = 8;
    if ( size === 1 ) {
      size = bytes.u64be( pos + 8 );
      header = 16;
    } else if ( size === 0 ) {
      size = end - pos;
    }
    if ( size < header || pos + size > end ) break;
    out.push( { type, start: pos + header, end: pos + size } );
    pos += size;
  }
  return out;
}

// ─── TIFF ────────────────────────────────────────────────────────────────────

export interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number; // absolute offset of the entry's value field
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8,
};

// Whether the TIFF block at `base` is little-endian ("II"), big-endian
// ("MM"), or not a TIFF block at all (null).
export const tiffIsLittleEndian = ( bytes: Bytes, base: number ): boolean | null => {
  const order = bytes.text( base, 2 );
  if ( order === "II" ) return true;
  if ( order === "MM" ) return false;
  return null;
};

export const readU16 = ( bytes: Bytes, offset: number, little: boolean ) => ( little
  ? bytes.u16le( offset )
  : bytes.u16be( offset ) );

export const readU32 = ( bytes: Bytes, offset: number, little: boolean ) => ( little
  ? bytes.u32le( offset )
  : bytes.u32be( offset ) );

// Parses the IFD at `base + ifdOffset` of the TIFF block starting at `base`
// (value offsets are relative to `base`); with no ifdOffset, its first IFD.
// The byte order comes from the block's header unless `little` is given, as
// it has to be for a maker note, which is a bare IFD with no header.
export function parseTiff(
  bytes: Bytes,
  base: number,
  ifdOffset?: number,
  little: boolean | null = tiffIsLittleEndian( bytes, base ),
): Map<number, IfdEntry> {
  const entries = new Map<number, IfdEntry>( );
  if ( base + 8 > bytes.length ) {
    bytes.overran = true;
    return entries;
  }
  if ( little === null ) return entries;
  const u16 = ( o: number ) => readU16( bytes, o, little );
  const u32 = ( o: number ) => readU32( bytes, o, little );
  const ifd = base + ( ifdOffset ?? u32( base + 4 ) );
  if ( ifd + 2 > bytes.length ) {
    bytes.overran = true;
    return entries;
  }
  const count = u16( ifd );
  for ( let i = 0; i < count; i += 1 ) {
    const entry = ifd + 2 + ( 12 * i );
    if ( entry + 12 > bytes.length ) {
      bytes.overran = true;
      break;
    }
    const tag = u16( entry );
    const type = u16( entry + 2 );
    const values = u32( entry + 4 );
    const size = ( TYPE_SIZES[type] ?? 1 ) * values;
    const valueOffset = size <= 4
      ? entry + 8
      : base + u32( entry + 8 );
    entries.set( tag, {
      tag, type, count: values, valueOffset,
    } );
  }
  return entries;
}

// Canon ShotInfo (MakerNote 0x0004) records the focus distance as a range in
// cm at int16 indexes 19 and 20 (ExifTool's FocusDistanceUpper/Lower; which
// is the near end varies by body). 0 means unknown and 65535 infinity. Returns
// the middle of the range in metres, as ExifTool's depth-of-field does.
// Canon writes its MakerNote little-endian; `little` is false for one a
// rewritten file stored big-endian.
export function canonFocusDistance(
  bytes: Bytes,
  shotInfo?: IfdEntry,
  little = true,
): number | null {
  if ( !shotInfo || shotInfo.type !== 3 || shotInfo.count < 21 ) return null;
  const upper = readU16( bytes, shotInfo.valueOffset + 38, little );
  const lower = readU16( bytes, shotInfo.valueOffset + 40, little );
  if ( !upper || !lower || upper === 0xffff || lower === 0xffff ) return null;
  return ( upper + lower ) / 200;
}

// Focus distance in metres from a CR3's Canon MakerNote, or null.
export async function readCr3FocusDistance(
  readSlice: SliceReader,
  fileSize: number,
): Promise<number | null> {
  const header = new Bytes( await readSlice( Math.min( HEADER_BYTES, fileSize ), 0 ) );
  const top = boxes( header, 0, header.length );
  if ( !top.some( box => box.type === "ftyp" ) ) return null;
  const moov = top.find( box => box.type === "moov" );
  if ( !moov ) return null;
  const uuid = boxes( header, moov.start, moov.end ).find( box => (
    box.type === "uuid" && header.hex( box.start, 16 ) === CANON_UUID
  ) );
  if ( !uuid ) return null;
  const cmt3 = boxes( header, uuid.start + 16, uuid.end ).find( box => box.type === "CMT3" );
  if ( !cmt3 ) return null;
  return canonFocusDistance( header, parseTiff( header, cmt3.start ).get( 0x0004 ) );
}

const RAW_EXTENSIONS = ["cr3", "cr2", "crw"];

export function isCanonRawUri( pathOrUri?: string | null ): boolean {
  if ( !pathOrUri ) return false;
  const name = pathOrUri.split( "?" )[0].split( "/" ).pop( ) ?? "";
  const dot = name.lastIndexOf( "." );
  return dot > 0 && RAW_EXTENSIONS.includes( name.slice( dot + 1 ).toLowerCase( ) );
}

export async function readCr3FocusDistanceFromFile( pathOrUri: string ): Promise<number | null> {
  const path = stripFilePrefix( pathOrUri );
  const { size } = await stat( path );
  return readCr3FocusDistance(
    ( length, position ) => read( path, length, position, "ascii" ),
    Number( size ),
  );
}
