import type { ApiTaxon } from "api/types";
import calculateConfidence from "components/Match/calculateConfidence";
import {
  TaxonResult,
} from "components/SharedComponents";
import React from "react";
import type { RealmTaxon } from "realmModels/types";
import type { UseSuggestionsSuggestion } from "sharedHooks/useSuggestions/types";

interface Props {
  accessibilityHint: string;
  fetchRemote?: boolean;
  onSelectGenus?: ( ) => void;
  onTaxonChosen: ( taxon?: RealmTaxon | ApiTaxon ) => void;
  suggestion: UseSuggestionsSuggestion;
}

const Suggestion = ( {
  accessibilityHint,
  fetchRemote = false,
  onSelectGenus,
  suggestion,
  onTaxonChosen,
}: Props ) => (
  <TaxonResult
    accessibilityHint={accessibilityHint}
    activeColor="bg-inatGreen"
    confidencePercentage={calculateConfidence( suggestion )}
    confidencePosition="text"
    fetchRemote={fetchRemote}
    first
    handleTaxonOrEditPress={onTaxonChosen}
    hideNavButtons
    lastScreen="Suggestions"
    onSelectGenus={onSelectGenus}
    taxon={suggestion?.taxon}
    testID={`SuggestionsList.taxa.${suggestion?.taxon?.id}`}
    vision
  />
);

export default Suggestion;
