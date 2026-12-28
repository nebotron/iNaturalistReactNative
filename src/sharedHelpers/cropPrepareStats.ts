import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "cropPrepareStats" );

// Whether the photos prepared for cropping (a full-size decode and a subject
// detection each) are ever cropped. 2,272 were prepared against about 1,606
// shown in the crop editor (Dec 23-25), without saying what became of the
// rest. Logged as crop_prepare_use when an import finishes and on
// backgrounding.
type Source = "picker" | "queue";

const emptyCounts = ( ) => ( {
  // For a photo in the picker, before it was picked, or one in a crop queue
  preparedPicker: 0,
  preparedQueue: 0,
  // Of those, photos already prepared once since launch
  repeated: 0,
  shownPicker: 0,
  shownQueue: 0,
  // Deleted without being shown: when an import finished, with every other one
  // the picker won't open on next, or alone
  clearedPicker: 0,
  clearedQueue: 0,
  released: 0,
} );
let counts = emptyCounts( );
// Prepared since launch and not yet shown or dropped
const waiting = new Map<string, Source>( );
const everPrepared = new Set<string>( );

const flush = ( ) => {
  if ( Object.values( counts ).every( count => count === 0 ) ) return;
  const byKind = counts;
  counts = emptyCounts( );
  logger.infoWithExtra( "crop_prepare_use", { ...byKind, stillWaiting: waiting.size } );
};

export const noteCropPrepared = ( uri: string, source: Source ) => {
  if ( source === "picker" ) counts.preparedPicker += 1;
  else counts.preparedQueue += 1;
  if ( everPrepared.has( uri ) ) counts.repeated += 1;
  everPrepared.add( uri );
  waiting.set( uri, source );
};

// The same prepare, now under the uri its photo was imported to
export const noteCropPrepareMoved = ( fromUri: string, toUri: string ) => {
  const source = waiting.get( fromUri );
  if ( !source ) return;
  waiting.delete( fromUri );
  waiting.set( toUri, source );
};

export const noteCropPrepareShown = ( uri: string ) => {
  const source = waiting.get( uri );
  if ( !source ) return;
  waiting.delete( uri );
  if ( source === "picker" ) counts.shownPicker += 1;
  else counts.shownQueue += 1;
};

export const noteCropPrepareReleased = ( uri: string ) => {
  if ( waiting.delete( uri ) ) counts.released += 1;
};

export const noteCropPreparesCleared = ( keep: Set<string> = new Set( ) ) => {
  waiting.forEach( ( source, uri ) => {
    if ( keep.has( uri ) ) return;
    waiting.delete( uri );
    if ( source === "picker" ) counts.clearedPicker += 1;
    else counts.clearedQueue += 1;
  } );
  flush( );
};

AppState.addEventListener( "change", state => {
  if ( state === "background" ) flush( );
} );
