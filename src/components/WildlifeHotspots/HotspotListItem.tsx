import {
  Body2,
  Body3,
  Body4,
  INatIcon,
  INatIconButton,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React from "react";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

import type { Hotspot, HotspotSpecies } from "./hooks/useRouteHotspots";

// The rows of text under a card's heading, which set its height
export const hotspotCardRows = ( hotspot: Hotspot ) => hotspot.topSpecies.length
  + ( hotspot.expectedSpecies === undefined
    ? 0
    : 1 )
  + ( hotspot.publicLand
    ? 3
    : 0 );

export const hotspotPinColor = ( hotspot: Hotspot | undefined, selected: boolean ) => {
  if ( selected ) return colors.inatGreen;
  return hotspot?.publicLand
    ? colors.publicLandBrown
    : colors.warningYellow;
};

interface Props {
  hotspot: Hotspot;
  // Null when not known, e.g. before the route to a moved hotspot loads
  detourMinutes: number | null;
  // The number or letter on the hotspot's map pin
  label: string;
  selected: boolean;
  onPress: () => void;
  onAddToRoute?: () => void;
  onSpeciesCountPress?: ( species: HotspotSpecies ) => void;
  onObservationCountPress?: () => void;
}

const HotspotListItem = ( {
  hotspot,
  detourMinutes,
  label,
  selected,
  onPress,
  onAddToRoute,
  onSpeciesCountPress,
  onObservationCountPress,
}: Props ) => {
  const { t } = useTranslation();
  const detourText = detourMinutes !== null && ( detourMinutes < 1
    ? t( "On-route" )
    : t( "X-min-detour", { minutes: detourMinutes } ) );

  return (
    <Pressable
      className="flex-1"
      onPress={onPress}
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
              backgroundColor: hotspotPinColor( hotspot, selected ),
            }}
          >
            <Body4 className="text-white font-bold">{label}</Body4>
          </View>
          <View className="flex-1">
            <Body2 className="font-bold">
              <Body2
                className="font-bold text-inatGreen underline"
                onPress={onObservationCountPress}
                accessibilityRole="button"
                accessibilityLabel={t( "View-X-observations-in-Explore", {
                  count: hotspot.observationCount,
                } )}
              >
                {t( "X-observations--lowercase", { count: hotspot.observationCount } )}
              </Body2>
              {hotspot.publicLand
                ? t( "comma-nearby" )
                : t( "comma-X-species", { count: hotspot.speciesCount } )}
            </Body2>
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
              onPress={onAddToRoute}
              accessibilityLabel={t( "Add-hotspot-to-route" )}
              testID="HotspotListItem.addToRoute"
            />
          )}
        </View>

        {hotspot.expectedSpecies !== undefined && (
          <Body3 className="mt-1 text-darkGray" numberOfLines={1}>
            {t( "About-X-more-species-predicted", {
              count: Math.round( hotspot.expectedSpecies ),
            } )}
          </Body3>
        )}

        {hotspot.publicLand && (
          <View className="mt-1">
            <Body3 className="font-bold" numberOfLines={1}>{hotspot.publicLand.name}</Body3>
            <Body3 className="text-darkGray" numberOfLines={1}>
              {hotspot.publicLand.manager ?? t( "Open-to-the-public" )}
            </Body3>
            <Body3 className="text-darkGray" numberOfLines={1}>
              {t( "Little-recorded-Check-local-rules" )}
            </Body3>
          </View>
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
                  {species.preferred_common_name || species.name}
                  {"  ·  "}
                  {species.id
                    ? (
                      <Body3
                        className="text-inatGreen underline"
                        onPress={() => onSpeciesCountPress?.( species )}
                        accessibilityRole="button"
                        accessibilityLabel={t( "View-X-observations-of-taxon-in-Explore", {
                          count: species.count,
                          taxon: species.preferred_common_name || species.name,
                        } )}
                      >
                        {species.count}
                      </Body3>
                    )
                    : species.count}
                </Body3>
              </View>
            ) )}
          </View>
        )}
      </View>
    </Pressable>
  );
};

export default HotspotListItem;
