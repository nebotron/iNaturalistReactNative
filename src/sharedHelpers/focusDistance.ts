import { read, stat } from "@dr.pogodin/react-native-fs";
import * as Exify from "@lodev09/react-native-exify";
import { NativeModules, Platform } from "react-native";
import type { Box, IfdEntry, SliceReader } from "sharedHelpers/cr3Metadata";
import {
  boxes,
  Bytes,
  canonFocusDistance,
  isCanonRawUri,
  parseTiff,
  readCr3FocusDistanceFromFile,
  readU16,
  readU32,
  tiffIsLittleEndian,
} from "sharedHelpers/cr3Metadata";
import exifUri from "sharedHelpers/exifUri";
import { log } from "sharedHelpers/logger";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";

const logger = log.extend( "focusDistance" );

// Why a read found no distance, for the log.
type OnMiss = ( reason: string ) => void;

// The Exif segment is at most 64KB and sits right after SOI (and maybe JFIF).
const JPEG_HEADER_BYTES = 128 * 1024;
// The Exif and maker note tags come at the start of the segment, ahead of the
// thumbnail that fills most of it. react-native-fs hands bytes over as base64,
// decoded in JS, and base64 decoding was 24% of samples in the bursts of high
// CPU use Dec 22-24 (cpu_profile doesn't name what asked for it).
const FIRST_READ_BYTES = 16 * 1024;

// The Exif IFD's MakerNote entry of the TIFF block at `base`, and the
// block's byte order, or why there is none.
function findMakerNote(
  bytes: Bytes,
  base: number,
): { makerNote: IfdEntry; little: boolean } | { reason: string } {
  const little = tiffIsLittleEndian( bytes, base );
  if ( little === null ) return { reason: "no_tiff_header" };
  const exifPointer = parseTiff( bytes, base ).get( 0x8769 );
  if ( !exifPointer ) return { reason: "no_exif_ifd" };
  const exif = parseTiff( bytes, base, readU32( bytes, exifPointer.valueOffset, little ) );
  const makerNote = exif.get( 0x927c );
  if ( !makerNote ) return { reason: "no_makernote" };
  return { makerNote, little };
}

const isAppleMakerNote = ( bytes: Bytes, makerNote: IfdEntry ) => (
  bytes.text( makerNote.valueOffset, 9 ) === "Apple iOS"
);

// Focus distance in metres from the Canon MakerNote ShotInfo of the TIFF
// (Exif) block at `base`.
function tiffFocusDistance( bytes: Bytes, base: number, miss: ( reason: string ) => null ) {
  const found = findMakerNote( bytes, base );
  if ( "reason" in found ) return miss( found.reason );
  const { makerNote, little } = found;
  // Apple's maker note has no tag that holds the focus distance on every
  // iPhone; see readAppleFocusInfo.
  if ( isAppleMakerNote( bytes, makerNote ) ) return miss( "apple_makernote" );
  // Canon's MakerNote is a bare IFD whose offsets count from the TIFF header,
  // in the file's byte order. A file rewritten big-endian may still carry the
  // MakerNote's original little-endian bytes, so the other order is tried
  // too, and only believed when ShotInfo starts with its own size in bytes,
  // as Canon's binary blocks do.
  const orders = [little, !little];
  for ( let i = 0; i < orders.length; i += 1 ) {
    const order = orders[i];
    const shotInfo = parseTiff( bytes, base, makerNote.valueOffset - base, order ).get( 0x0004 );
    const valid = shotInfo?.type === 3 && shotInfo.count >= 21 && (
      order === little
      || readU16( bytes, shotInfo.valueOffset, order ) === shotInfo.count * 2
    );
    if ( valid ) {
      return canonFocusDistance( bytes, shotInfo, order ) ?? miss( "shot_info_without_distance" );
    }
  }
  return miss( "no_shot_info" );
}

const uint = ( bytes: Bytes, pos: number, size: number ): number => {
  if ( size === 2 ) return bytes.u16be( pos );
  if ( size === 4 ) return bytes.u32be( pos );
  if ( size === 8 ) return bytes.u64be( pos );
  return 0;
};

// Where a HEIF's Exif item lies in the file, from its meta box's iinf and iloc.
function heifExifLocation(
  bytes: Bytes,
  meta: Box,
): { offset: number; length: number } | null {
  // meta, iinf, infe and iloc are full boxes: version and flags come first.
  const children = boxes( bytes, meta.start + 4, meta.end );
  const iinf = children.find( box => box.type === "iinf" );
  const iloc = children.find( box => box.type === "iloc" );
  if ( !iinf || !iloc ) return null;
  const iinfHeader = iinf.start + 4 + ( bytes.u8( iinf.start ) === 0
    ? 2
    : 4 );
  let exifId: number | null = null;
  boxes( bytes, iinfHeader, iinf.end ).forEach( infe => {
    const version = bytes.u8( infe.start );
    if ( infe.type !== "infe" || version < 2 ) return;
    const idSize = version === 2
      ? 2
      : 4;
    const type = bytes.text( infe.start + 4 + idSize + 2, 4 );
    if ( type === "Exif" && exifId === null ) exifId = uint( bytes, infe.start + 4, idSize );
  } );
  if ( exifId === null ) return null;

  const version = bytes.u8( iloc.start );
  let pos = iloc.start + 4;
  /* eslint-disable no-bitwise -- packed field sizes */
  const offsetSize = bytes.u8( pos ) >> 4;
  const lengthSize = bytes.u8( pos ) & 0xf;
  const baseOffsetSize = bytes.u8( pos + 1 ) >> 4;
  const indexSize = version > 0
    ? bytes.u8( pos + 1 ) & 0xf
    : 0;
  /* eslint-enable no-bitwise */
  pos += 2;
  const idSize = version < 2
    ? 2
    : 4;
  const itemCount = uint( bytes, pos, idSize );
  pos += idSize;
  for ( let i = 0; i < itemCount && pos < iloc.end; i += 1 ) {
    const id = uint( bytes, pos, idSize );
    pos += idSize + ( version > 0
      ? 2
      : 0 ) + 2; // construction method, data reference index
    const baseOffset = uint( bytes, pos, baseOffsetSize );
    pos += baseOffsetSize;
    const extentCount = bytes.u16be( pos );
    pos += 2;
    const extentSize = indexSize + offsetSize + lengthSize;
    if ( id === exifId && extentCount > 0 ) {
      return {
        offset: baseOffset + uint( bytes, pos + indexSize, offsetSize ),
        length: uint( bytes, pos + indexSize + offsetSize, lengthSize ),
      };
    }
    pos += extentCount * extentSize;
  }
  return null;
}

// Parses up to `length` bytes at `position`. Only the first few are read unless
// parsing them ran past their end.
async function parseSlice<T>(
  readSlice: SliceReader,
  length: number,
  position: number,
  parse: ( bytes: Bytes ) => T,
): Promise<T> {
  const maxLength = Math.min( length, JPEG_HEADER_BYTES );
  const start = new Bytes( await readSlice( Math.min( maxLength, FIRST_READ_BYTES ), position ) );
  const parsed = parse( start );
  if ( !start.overran || maxLength <= FIRST_READ_BYTES ) return parsed;
  return parse( new Bytes( await readSlice( maxLength, position ) ) );
}

// What `parse` makes of a JPEG's or HEIF's Exif, given the bytes holding its
// TIFF block and where in them that starts, or null after reporting why there
// is none to `miss`. Both can be called again once more of the file is read;
// the last call counts.
async function parseExif<T>(
  readSlice: SliceReader,
  fileSize: number,
  miss: ( reason: string ) => null,
  parse: ( bytes: Bytes, base: number ) => T,
): Promise<T | null> {
  const found = await parseSlice( readSlice, fileSize, 0, bytes => {
    if ( bytes.u16be( 0 ) !== 0xffd8 ) {
      // A HEIF (an iPhone's .HEIC, Canon's .HIF) keeps its Exif as an item
      // located by the meta box.
      const top = boxes( bytes, 0, bytes.length );
      if ( top[0]?.type !== "ftyp" ) return miss( "not_jpeg_or_heif" );
      const meta = top.find( box => box.type === "meta" );
      if ( !meta ) {
        // boxes() leaves out one that runs past the end
        bytes.overran = true;
        return miss( "not_jpeg_or_heif" );
      }
      const exifItem = heifExifLocation( bytes, meta );
      return exifItem
        ? { exifItem }
        : miss( "heif_without_exif" );
    }
    let pos = 2;
    while ( pos + 4 <= bytes.length && bytes.u8( pos ) === 0xff ) {
      const marker = bytes.u8( pos + 1 );
      const length = bytes.u16be( pos + 2 );
      if ( marker === 0xda || length < 2 ) return miss( "no_exif_segment" );
      if ( marker === 0xe1 && bytes.text( pos + 4, 6 ) === "Exif" ) {
        return { parsed: parse( bytes, pos + 10 ) };
      }
      pos += 2 + length;
    }
    if ( pos + 4 > bytes.length ) bytes.overran = true;
    return miss( "no_exif_segment" );
  } );
  if ( !found ) return null;
  if ( "parsed" in found ) return found.parsed;
  const { offset, length } = found.exifItem;
  return parseSlice(
    readSlice,
    Math.min( length, fileSize - offset ),
    offset,
    // The item starts with the offset of the TIFF header past these 4 bytes.
    bytes => parse( bytes, 4 + bytes.u32be( 0 ) ),
  );
}

// Focus distance in metres from a Canon JPEG's or HEIF's MakerNote ShotInfo.
export async function readJpegFocusDistance(
  readSlice: SliceReader,
  fileSize: number,
  onMiss: OnMiss = ( ) => undefined,
): Promise<number | null> {
  let missed = "";
  const miss = ( reason: string ) => {
    missed = reason;
    return null;
  };
  const distance = await parseExif(
    readSlice,
    fileSize,
    miss,
    ( bytes, base ) => tiffFocusDistance( bytes, base, miss ),
  );
  if ( distance === null ) onMiss( missed );
  return distance;
}

// What an iPhone's maker note says about focus, uncalibrated. Field data and
// sample photos disagree on what these mean: FocusDistanceRange (0x000c)
// matched the subject on an iPhone 6 Plus but was off by tens of metres on an
// iPhone 8 and 11 Pro, and AFMeasuredDepth (0x0038, the LiDAR depth on Pro
// models) read 383 for a car ~3.5 m away but 1084 with the focus ~1 m away.
// So they are only logged (photo_apple_focus), to be fitted against photos
// taken at measured distances, and never shown as a distance.
export interface AppleFocusInfo {
  makerNoteVersion?: number;
  focusDistanceRange?: [number, number];
  focusPosition?: number;
  afMeasuredDepth?: number;
  afConfidence?: number;
}

const toInt32 = ( value: number ) => ( value > 0x7fffffff
  ? value - 0x100000000
  : value );

function appleFocusInfo( bytes: Bytes, base: number ): AppleFocusInfo | null {
  const found = findMakerNote( bytes, base );
  if ( "reason" in found || !isAppleMakerNote( bytes, found.makerNote ) ) return null;
  // "Apple iOS\0", a version, then a byte order mark; the IFD starts at 14
  // and its offsets count from the start of the maker note.
  const start = found.makerNote.valueOffset;
  const little = tiffIsLittleEndian( bytes, start + 12 );
  if ( little === null ) return null;
  const tags = parseTiff( bytes, start, 14, little );
  const int32 = ( tag: number ): number | undefined => {
    const entry = tags.get( tag );
    return entry && ( entry.type === 9 || entry.type === 4 )
      ? toInt32( readU32( bytes, entry.valueOffset, little ) )
      : undefined;
  };
  const srational = ( offset: number ): number | undefined => {
    const denominator = toInt32( readU32( bytes, offset + 4, little ) );
    return denominator
      ? toInt32( readU32( bytes, offset, little ) ) / denominator
      : undefined;
  };
  const range = tags.get( 0x000c );
  const near = range?.type === 10 && range.count === 2
    ? srational( range.valueOffset )
    : undefined;
  const far = range?.type === 10 && range.count === 2
    ? srational( range.valueOffset + 8 )
    : undefined;
  return {
    makerNoteVersion: int32( 0x0001 ),
    focusDistanceRange: near !== undefined && far !== undefined
      ? [near, far]
      : undefined,
    focusPosition: int32( 0x002f ),
    afMeasuredDepth: int32( 0x0038 ),
    afConfidence: int32( 0x003d ),
  };
}

export async function readAppleFocusInfo(
  readSlice: SliceReader,
  fileSize: number,
): Promise<AppleFocusInfo | null> {
  return parseExif( readSlice, fileSize, ( ) => null, appleFocusInfo );
}

export async function readAppleFocusInfoFromFile(
  pathOrUri: string,
): Promise<AppleFocusInfo | null> {
  const path = stripFilePrefix( pathOrUri );
  const { size } = await stat( path );
  return readAppleFocusInfo(
    ( length, position ) => read( path, length, position, "ascii" ),
    Number( size ),
  );
}

// Importing a photo asks for its focus distance for each copy made of it (the
// upload copy, the original, a crop). Keyed by size and time too, so a file
// written again is read again.
const MAX_REMEMBERED_READS = 50;
const rememberedReads = new Map<string, { distance: number | null; missed?: string }>( );

export async function readFocusDistanceFromFile(
  pathOrUri: string,
  onMiss?: OnMiss,
): Promise<number | null> {
  if ( isCanonRawUri( pathOrUri ) ) {
    const distance = await readCr3FocusDistanceFromFile( pathOrUri );
    if ( distance === null ) onMiss?.( "raw_without_distance" );
    return distance;
  }
  const path = stripFilePrefix( pathOrUri );
  const { size, mtime } = await stat( path );
  const key = [path, size, Number( mtime )].join( "|" );
  let result = rememberedReads.get( key );
  if ( !result ) {
    let missed: string | undefined;
    const distance = await readJpegFocusDistance(
      ( length, position ) => read( path, length, position, "ascii" ),
      Number( size ),
      reason => { missed = reason; },
    );
    result = { distance, missed };
    rememberedReads.set( key, result );
    if ( rememberedReads.size > MAX_REMEMBERED_READS ) {
      rememberedReads.delete( rememberedReads.keys( ).next( ).value as string );
    }
  }
  if ( result.missed ) onMiss?.( result.missed );
  return result.distance;
}

// The local copy of a photo is re-encoded through ImageIO, which keeps the
// standard Exif tags but drops Canon's MakerNote, so the focus distance only
// survives if it is copied into the standard SubjectDistance tag.
export async function copyFocusDistance( sourceUri: string, destinationUri: string ) {
  if ( sourceUri.startsWith( "ph://" ) ) return;
  try {
    const distance = await readFocusDistanceFromFile( sourceUri );
    if ( distance === null ) return;
    // iOS rewrites only the metadata; Exify decodes and re-encodes the photo,
    // which costs the upload copy another lossy JPEG generation.
    const writeSubjectDistance = ( NativeModules as {
      ImageCropper?: {
        writeSubjectDistance?: ( path: string, distance: number ) => Promise<boolean>;
      };
    } ).ImageCropper?.writeSubjectDistance;
    if ( Platform.OS === "ios" && writeSubjectDistance ) {
      await writeSubjectDistance( stripFilePrefix( destinationUri ), distance );
      return;
    }
    await Exify.write( exifUri( destinationUri ), { SubjectDistance: distance } );
  } catch ( error ) {
    logger.warn( "Could not copy the focus distance into a photo", error );
  }
}
