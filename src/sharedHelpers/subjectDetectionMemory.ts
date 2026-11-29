import { log } from "sharedHelpers/logger";
import { readFootprintMB } from "sharedHelpers/memoryWatermark";

const logger = log.extend( "subjectDetectionMemory" );

// On Nov 29 Identify climbed 800 MB per 10 s while subject detection ran flat
// out, ~6 every 10 s, and nothing else counted moved. Each
// detection downloads the original, reads its size through React Native's
// image loader, then decodes and detects natively. This says which of those
// the footprint grows over, logged as subject_detection_memory per BATCH jobs.
const BATCH = 20;

type Stage = "download" | "size" | "detect";
const STAGES: Stage[] = ["download", "size", "detect"];

interface MeasuredJob {
  grewMB: Record<Stage, number>;
  netMB: number;
  // Other detections already running when this one started, whose memory
  // lands in this one's numbers too
  overlapping: number;
}

let jobs: MeasuredJob[] = [];
let batchStartMB: number | null = null;
let running = 0;

const round = ( value: number ) => Math.round( value );
const mean = ( values: number[] ) => ( values.length
  ? round( values.reduce( ( sum, value ) => sum + value, 0 ) / values.length )
  : null );

const logBatch = ( endMB: number ) => {
  const batch = jobs;
  jobs = [];
  const alone = batch.filter( job => job.overlapping === 0 );
  const stages = Object.fromEntries( STAGES.map( name => [name, {
    meanMB: mean( batch.map( job => job.grewMB[name] ) ),
    maxMB: Math.max( ...batch.map( job => job.grewMB[name] ) ),
  }] ) );
  logger.infoWithExtra( "subject_detection_memory", {
    count: batch.length,
    stages: JSON.stringify( stages ),
    meanNetMB: mean( batch.map( job => job.netMB ) ),
    sumNetMB: round( batch.reduce( ( sum, job ) => sum + job.netMB, 0 ) ),
    alone: alone.length,
    meanNetAloneMB: mean( alone.map( job => job.netMB ) ),
    startMB: batchStartMB,
    endMB,
  } );
  batchStartMB = null;
};

// Runs one detection, reading the footprint after each stage it reports
const measureDetectionStages = async <T>(
  run: ( stageDone: ( stage: Stage ) => Promise<void> ) => Promise<T>,
): Promise<T> => {
  const overlapping = running;
  running += 1;
  const startMB = await readFootprintMB( );
  if ( batchStartMB === null ) batchStartMB = startMB;
  let lastMB = startMB;
  const grewMB: Record<Stage, number> = { download: 0, size: 0, detect: 0 };
  const stageDone = async ( stage: Stage ) => {
    const nowMB = await readFootprintMB( );
    if ( nowMB !== null && lastMB !== null ) grewMB[stage] = nowMB - lastMB;
    lastMB = nowMB;
  };
  try {
    return await run( stageDone );
  } finally {
    running -= 1;
    if ( startMB !== null && lastMB !== null ) {
      jobs.push( { grewMB, netMB: lastMB - startMB, overlapping } );
      if ( jobs.length >= BATCH ) logBatch( lastMB );
    }
  }
};

export default measureDetectionStages;
