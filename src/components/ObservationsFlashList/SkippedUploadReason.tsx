import classnames from "classnames";
import { Body4 } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";
import type { MissingBasicsField } from "realmModels/types";
import { useTranslation } from "sharedHooks";
import useStore from "stores/useStore";

interface Props {
  className?: string;
  observation: {
    missing_basics_fields?: MissingBasicsField[];
    needs_sync?: boolean;
    uuid: string;
  };
  // Shrinks the text to fit one line instead of wrapping
  singleLine?: boolean;
}

// Says why the last sync didn't upload this observation. Goes away once nothing is missing.
const SkippedUploadReason = ( { className, observation, singleLine = false }: Props ) => {
  const { t } = useTranslation( );
  const skipped = useStore( state => state.skippedUploadUuids.includes( observation.uuid ) );
  const missing = observation.missing_basics_fields ?? [];
  if ( !skipped || !observation.needs_sync || missing.length === 0 ) return null;

  const reasons = {
    taxon: t( "no-ID--skipped-upload" ),
    location: t( "no-location--skipped-upload" ),
    date: t( "no-date--skipped-upload" ),
    evidence: t( "no-photo-or-sound--skipped-upload" ),
  };

  return (
    <View
      className={classnames( "self-start rounded-sm bg-warningRed px-1.5 py-0.5", className )}
      testID={`SkippedUploadReason.${observation.uuid}`}
    >
      <Body4
        className="text-white"
        numberOfLines={singleLine
          ? 1
          : undefined}
        adjustsFontSizeToFit={singleLine}
      >
        {t( "Not-uploaded-reasons", {
          reasons: missing.map( field => reasons[field] ).join( ", " ),
        } )}
      </Body4>
    </View>
  );
};

export default SkippedUploadReason;
