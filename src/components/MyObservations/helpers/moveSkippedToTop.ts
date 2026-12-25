// Puts the observations the last sync skipped first, keeping the list's own order within them and
// within the rest. Only moves ones already in the list, so a deleted one doesn't come back.
const moveSkippedToTop = <T extends { uuid: string }>(
  observationIds: T[],
  skippedUuids: string[],
): T[] => {
  if ( skippedUuids.length === 0 ) return observationIds;
  const skipped = new Set( skippedUuids );
  const first = observationIds.filter( ( { uuid } ) => skipped.has( uuid ) );
  if ( first.length === 0 ) return observationIds;
  return [...first, ...observationIds.filter( ( { uuid } ) => !skipped.has( uuid ) )];
};

export default moveSkippedToTop;
