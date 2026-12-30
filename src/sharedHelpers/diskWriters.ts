import { MMKV } from "react-native-mmkv";

// Bytes JavaScript has written to disk since launch, by what wrote them, for
// perf_disk (diskWriteStats.ts). Photo files written natively are counted there.
const writtenBytes: Record<string, number> = {};

export const countDiskWrite = ( writer: string, bytes: number ) => {
  writtenBytes[writer] = ( writtenBytes[writer] ?? 0 ) + bytes;
};

export const diskWriterTotals = ( ): Record<string, number> => ( { ...writtenBytes } );

const mmkvValueBytes = ( value: boolean | string | number | ArrayBuffer ): number => {
  // Nearly all JSON in English, at a byte a character
  if ( typeof value === "string" ) return value.length;
  if ( value instanceof ArrayBuffer ) return value.byteLength;
  return 8;
};

let counting = false;

// Counts what's set in every MMKV store, as "mmkv:<store>". A store that fills
// its file writes all of it out again, which isn't seen here: what a store
// really writes is at least this.
export const countMmkvWrites = ( ) => {
  if ( counting ) return;
  counting = true;
  const { set } = MMKV.prototype;
  MMKV.prototype.set = function countedSet( key, value ) {
    // eslint-disable-next-line dot-notation
    countDiskWrite( `mmkv:${this["id"]}`, key.length + mmkvValueBytes( value ) );
    set.call( this, key, value );
  };
};
