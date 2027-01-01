import { fontBold } from "appConstants/fontFamilies";
import { Body4 } from "components/SharedComponents";
import { View } from "components/styledComponents";
import i18n from "i18next";
import type { Ref } from "react";
import React, {
  useEffect, useImperativeHandle, useRef, useState,
} from "react";
import { usesMetricSystem } from "react-native-localize";
import type { Region } from "react-native-maps";

const MAX_BAR_WIDTH = 100;
const METERS_PER_DEGREE = 111320;
const METERS_PER_MILE = 1609.344;
const METERS_PER_FOOT = 0.3048;

const niceNumber = ( max: number ) => {
  const pow = 10 ** Math.floor( Math.log10( max ) );
  return [5, 2, 1].map( n => n * pow ).find( n => n <= max ) || pow;
};

type Unit = "km" | "m" | "mi" | "ft";

const unitLabel = ( unit: Unit, value: number ) => {
  switch ( unit ) {
    case "km": return i18n.t( "X-km--distance", { value } );
    case "m": return i18n.t( "X-m--distance", { value } );
    case "mi": return i18n.t( "X-mi--distance", { value } );
    default: return i18n.t( "X-ft--distance", { value } );
  }
};

interface Scale {
  label: string;
  width: number;
}

// Null where the region or the map has no size yet
const scaleFor = ( region: Region | null | undefined, mapWidth: number ): Scale | null => {
  if ( !region?.longitudeDelta || !mapWidth ) return null;
  const metersPerPixel = ( region.longitudeDelta * METERS_PER_DEGREE
    * Math.cos( ( region.latitude * Math.PI ) / 180 ) ) / mapWidth;
  if ( !( metersPerPixel > 0 ) ) return null;
  const maxMeters = metersPerPixel * MAX_BAR_WIDTH;
  let unitMeters: number;
  let unit: Unit;
  if ( usesMetricSystem( ) ) {
    [unitMeters, unit] = maxMeters >= 1000
      ? [1000, "km"]
      : [1, "m"];
  } else {
    [unitMeters, unit] = maxMeters >= METERS_PER_MILE
      ? [METERS_PER_MILE, "mi"]
      : [METERS_PER_FOOT, "ft"];
  }
  const value = niceNumber( maxMeters / unitMeters );
  return {
    label: unitLabel( unit, value ),
    width: Math.round( ( value * unitMeters ) / metersPerPixel ),
  };
};

interface Props {
  region?: Region | null;
  mapWidth: number;
  className?: string;
  // Lets the map push regions mid-gesture without re-rendering itself
  liveRegionRef?: Ref<( r: Region ) => void>;
}

const ScaleBar = ( {
  region: committedRegion, mapWidth, className = "absolute left-2 top-2", liveRegionRef,
}: Props ) => {
  const [liveRegion, setLiveRegion] = useState<Region | null>( null );
  const scale = scaleFor( liveRegion || committedRegion, mapWidth );
  const drawnScale = useRef( scale );
  useEffect( ( ) => { drawnScale.current = scale; } );
  // The map sends a region for every frame it moves, and panning leaves the scale
  // as it was: drawing it again each time was half of Explore's updates
  // (perf_render, Jan 1)
  useImperativeHandle( liveRegionRef, ( ) => ( region: Region ) => {
    const next = scaleFor( region, mapWidth );
    const drawn = drawnScale.current;
    if ( next?.label === drawn?.label && next?.width === drawn?.width ) return;
    setLiveRegion( region );
  }, [mapWidth] );
  if ( !scale ) return null;
  const { label, width } = scale;
  return (
    <View
      className={`${className} px-1.5 py-1`}
      pointerEvents="none"
    >
      <Body4 className="text-white mb-0.5" style={{ fontFamily: fontBold }}>{label}</Body4>
      <View
        className="h-1 bg-white border border-t-0 border-black"
        style={{ width }}
      />
    </View>
  );
};

export default ScaleBar;
