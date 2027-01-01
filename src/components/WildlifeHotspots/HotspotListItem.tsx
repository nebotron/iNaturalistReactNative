import {
  Body2,
  Body3,
  Body4,
  INatIcon,
  INatIconButton,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React, { memo } from "react";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

import type { Hotspot, HotspotSpecies } from "./hooks/useRouteHotspots";

// The rows of text under a card's heading, which set its height
export const hotspotCardRows = ( hotspot: Hotspot ) => hotspot.topSpecies.length
  // The names of the species predicted can wrap
  + ( hotspot.predictedSpecies
    ? 2
    : 0 );

export const hotspotPinColor = ( selected: boolean ) => ( selected
  ? colors.inatGreen
  : colors.warningYellow );

const speciesName = ( species: HotspotSpecies ) => (
  species.preferred_common_name || species.name
);

interface Props {
  hotspot: Hotspot;
  // Null when not known, e.g. before the route to a moved hotspot loads
  detourMinutes: number | null;
  // The number or letter on the hotspot's map pin
  label: string;
  selected: boolean;
  // These are given the card's hotspot, so they can stay the same functions from
  // one render to the next (see memo below)
  onPress: ( hotspot: Hotspot ) => void;
  onAddToRoute?: ( hotspot: Hotspot ) => void;
  // Opens the page of a predicted species
  onSpeciesPress?: ( species: HotspotSpecies ) => void;
  onSpeciesCountPress?: ( hotspot: Hotspot, species: HotspotSpecies ) => void;
  onObservationCountPress?: ( hotspot: Hotspot ) => void;
}

const HotspotListItem = ( {
  hotspot,
  detourMinutes,
  label,
  selected,
  onPress,
  onAddToRoute,
  onSpeciesPress,
  onSpeciesCountPress,
  onObservationCountPress,
}: Props ) => {
  const { t } = useTranslation();
  const detourText = detourMinutes !== null && ( detourMinutes < 1
    ? t( "On-route" )
    : t( "X-min-detour", { minutes: detourMinutes } ) );
  const isRecorded = hotspot.observationCount > 0;
  const speciesLink = ( species: HotspotSpecies ) => (
    <Body3
      className="text-inatGreen underline"
      onPress={() => onSpeciesPress?.( species )}
      accessibilityRole="link"
    >
      {speciesName( species )}
    </Body3>
  );

  return (
    <Pressable
      className="flex-1"
      onPress={() => onPress( hotspot )}
      accessibilityRole="button"
      accessibilityLabel={t( "Hotspot-X-with-Y-observations", {
        number: label,
        count: hotspot.observationCount,
      } )}
    >
      <View className="flex-1 p-2 bg-white border border-lightGray">
        <View className="flex-row items-center">
          <View
            className="w-6 h-6 rounded-full items-center justify-center mr-2 border border-white"
            style={{
              backgroundColor: hotspotPinColor( selected ),
            }}
          >
            <Body4 className="text-white font-bold">{label}</Body4>
          </View>
          <View className="flex-1">
            {isRecorded
              ? (
                <Body2 className="font-bold">
                  <Body2
                    className="font-bold text-inatGreen underline"
                    onPress={() => onObservationCountPress?.( hotspot )}
                    accessibilityRole="button"
                    accessibilityLabel={t( "View-X-observations-in-Explore", {
                      count: hotspot.observationCount,
                    } )}
                  >
                    {t( "X-observations--lowercase", { count: hotspot.observationCount } )}
                  </Body2>
                  {t( "comma-X-species", { count: hotspot.speciesCount } )}
                </Body2>
              )
              : (
                <Body2 className="font-bold">
                  {hotspot.isUnrecorded
                    ? t( "Nothing-recorded-here-yet" )
                    : t( "No-recent-observations-here" )}
                </Body2>
              )}
          </View>
          {detourText && (
            <View className="flex-row items-center">
              <INatIcon name="location" size={12} color={colors.darkGray} />
              <Body3 className="ml-1 text-darkGray">{detourText}</Body3>
            </View>
          )}
          {onAddToRoute && (
            <INatIconButton
              className="w-8 h-8 ml-1"
              icon="plus"
              size={18}
              color={colors.inatGreen}
              onPress={() => onAddToRoute( hotspot )}
              accessibilityLabel={t( "Add-hotspot-to-route" )}
              testID="HotspotListItem.addToRoute"
            />
          )}
        </View>

        {hotspot.predictedSpecies && (
          <Body3 className="mt-1 text-darkGray" numberOfLines={2}>
            {isRecorded
              ? t( "Ranked-higher-for-predicted-species" )
              : t( "Suggested-for-predicted-species" )}
            {/* With nothing recorded, they're the ones listed below */}
            {isRecorded && hotspot.predictedSpecies.map( ( species, i ) => (
              <React.Fragment key={species.id}>
                {i === 0
                  ? " "
                  : ", "}
                {speciesLink( species )}
              </React.Fragment>
            ) )}
          </Body3>
        )}

        {hotspot.topSpecies.length > 0 && (
          <View className="mt-1">
            {hotspot.topSpecies.map( species => (
              <View
                key={species.id ?? species.name}
                className="flex-row items-center mb-0.5"
              >
                <INatIcon
                  name={species.iconic_taxon_name
                    ? `iconic-${species.iconic_taxon_name.toLowerCase( )}`
                    : "iconic-unknown"}
                  size={14}
                  color={colors.inatGreen}
                />
                <Body3
                  className="ml-2 flex-1 text-darkGray"
                  numberOfLines={1}
                >
                  {species.count === 0
                    ? speciesLink( species )
                    : speciesName( species )}
                  {"  ·  "}
                  {species.count === 0 && t( "predicted--species" )}
                  {species.count > 0 && ( species.id
                    ? (
                      <Body3
                        className="text-inatGreen underline"
                        onPress={() => onSpeciesCountPress?.( hotspot, species )}
                        accessibilityRole="button"
                        accessibilityLabel={t( "View-X-observations-of-taxon-in-Explore", {
                          count: species.count,
                          taxon: speciesName( species ),
                        } )}
                      >
                        {species.count}
                      </Body3>
                    )
                    : species.count )}
                </Body3>
              </View>
            ) )}
          </View>
        )}
      </View>
    </Pressable>
  );
};

// Every card in the carousel was drawn again whenever the screen or the carousel
// was, about 440 components each time (perf_render, Jan 1)
export default memo( HotspotListItem );
