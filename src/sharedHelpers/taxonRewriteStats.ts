// Why species fetched from the server are saved to Realm again, for
// realm_write_summary (realmWriteStats.ts). Unchanged ones are skipped
// (Taxon.saveChanged). Counts only: how many were checked, and how many had each
// field differ ("new" if not saved before, "taxonPhotosAged" if only the date
// their photos were last fetched needed renewing).
let checked = 0;
let differing: Record<string, number> = {};

export const recordTaxonCheck = ( differences: string[] ) => {
  checked += 1;
  differences.forEach( field => {
    differing[field] = ( differing[field] ?? 0 ) + 1;
  } );
};

// The counts since the last call. The fields are a JSON string since the log's
// extra takes only primitives.
export const takeTaxonRewriteStats = ( ) => {
  const taken = {
    taxaChecked: checked,
    taxonFields: JSON.stringify( differing ),
  };
  checked = 0;
  differing = {};
  return taken;
};
