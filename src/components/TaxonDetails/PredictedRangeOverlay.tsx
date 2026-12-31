import type { Query } from "@tanstack/react-query";
import React from "react";
import type { Region } from "react-native-maps";
import { Overlay } from "react-native-maps";
import type { HabitatTile } from "sharedHelpers/speciesHabitats";
import {
  fetchHabitatTiles,
  fetchSpeciesHabitat,
  tilesInRegion,
} from "sharedHelpers/speciesHabitats";
import type { SpeciesRange } from "sharedHelpers/speciesRanges";
import { useQuery } from "sharedHooks";

interface Props {
  range: SpeciesRange;
  region: Region;
  taxonId: number;
}

// A species' predicted range, for a map showing `region`. Zoomed in, only the
// parts of it with habitat that suits the species are shaded, once they've
// been drawn; until then, or if they can't be, all of it is.
const PredictedRangeOverlay = ( { range, region, taxonId }: Props ) => {
  const { data: habitat } = useQuery(
    ["fetchSpeciesHabitat", taxonId],
    ( ) => fetchSpeciesHabitat( taxonId ),
    {
      // Read from the app itself, so it works offline and never changes
      networkMode: "always",
      retry: false,
      staleTime: Infinity,
    },
  );
  const span = tilesInRegion( region );
  const showsHabitat = !!habitat && !!span;
  const { data: tiles } = useQuery(
    ["fetchHabitatTiles", taxonId, span, range.color],
    ( ) => ( habitat && span
      ? fetchHabitatTiles( taxonId, habitat, range.pixels, span, range.color )
      : null ),
    {
      enabled: showsHabitat,
      // Fails at once offline, which brings the whole range back
      networkMode: "always",
      // Tiles stay up while the ones for a new part of the map are drawn
      placeholderData: ( previous?: HabitatTile[] | null, query?: Query ) => (
        query?.queryKey[1] === taxonId
          ? previous
          : undefined
      ),
      retry: 1,
      staleTime: Infinity,
    },
  );

  if ( !showsHabitat || !tiles ) {
    return <Overlay key="range" bounds={range.bounds} image={{ uri: range.uri }} />;
  }
  return tiles.map( tile => (
    <Overlay key={tile.key} bounds={tile.bounds} image={{ uri: tile.uri }} />
  ) );
};

export default PredictedRangeOverlay;
