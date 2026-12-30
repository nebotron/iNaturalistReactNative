// Why species that suggestions return are saved to Realm again, for
// realm_write_summary (realmWriteStats.ts). Unchanged ones are skipped
// (Taxon.isSavedUnchanged), yet they were still saved 304 times in 2.6 days
// (Dec 27-30). Counts only: how many were checked, and how many had each field
// differ ("new" if not saved before, "aged" if last saved over a day ago).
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
