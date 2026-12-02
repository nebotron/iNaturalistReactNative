import { refresh } from "@react-native-community/netinfo";
import { useNavigation } from "@react-navigation/native";
import type { PosterLayout, PosterLeaf } from "components/Explore/helpers/posterLayout";
import layoutPoster, {
  branchLabels,
  CLADE_FONT_SIZE,
  cladeLabelFits,
  namedGroupIds,
} from "components/Explore/helpers/posterLayout";
import type { PosterTaxonName } from "components/Explore/hooks/usePosterSpecies";
import {
  usePosterSpecies,
  usePosterTaxonNames,
} from "components/Explore/hooks/usePosterSpecies";
import {
  ActivityIndicator,
  Body3,
  Body4,
  BottomSheet,
  INatIcon,
  INatIconButton,
  OfflineNotice,
} from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { View } from "components/styledComponents";
import type { ExploreStackScreenProps } from "navigation/types";
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import type { LayoutChangeEvent } from "react-native";
import { useWindowDimensions } from "react-native";
import Svg, {
  Circle, G, Path, Text as SvgText,
} from "react-native-svg";
import type { ResumableZoomRefType, TapGestureEvent } from "react-native-zoom-toolkit";
import { ResumableZoom } from "react-native-zoom-toolkit";
import { useTranslation } from "sharedHooks";
import { getShadow } from "styles/global";

const PAPER = "#FBF8F1";
const INK = "#2C2A26";
// The poster is drawn at this multiple of the size it fits the screen at, then
// shrunk to fit, so lines and labels stay sharp when zoomed in this far
const RENDER_SCALE = 2;
// Sticker photos are decoded at about the size they reach fully zoomed in, in
// pixels per poster unit. Every sticker is on screen at once, so decoding them
// bigger would hold hundreds of megabytes for a full poster
const STICKER_PIXELS_PER_UNIT = 3;
const MIN_STICKER_PIXELS = 64;
const STICKER_BORDER = 2.5;
const PADDING = 8;
const DROP_SHADOW = getShadow( {
  offsetHeight: 4,
  elevation: 6,
} );

interface Props {
  canFetch?: boolean;
  isConnected: boolean;
  queryParams: Record<string, unknown>;
  // How many species match the search, for the header
  onCount?: ( count: number ) => void;
}

// Common names of groups are often all lowercase ("rose family"), which looks
// unfinished as a heading on the poster
const displayName = ( taxon?: PosterTaxonName | null ) => {
  const name = taxon?.commonName || taxon?.name || "";
  return name.charAt( 0 ).toLocaleUpperCase( ) + name.slice( 1 );
};

const PosterSvg = React.memo( ( {
  layout,
  names,
  pixelSize,
}: {
  layout: PosterLayout;
  names: Map<number, PosterTaxonName>;
  pixelSize: number;
} ) => {
  const { size } = layout;
  const labels = useMemo(
    ( ) => branchLabels( layout, id => displayName( names.get( id ) ) ),
    [layout, names],
  );
  return (
    <Svg
      width={pixelSize}
      height={pixelSize}
      viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
    >
      <G>
        {layout.edges.map( edge => (
          <Path
            key={edge.key}
            d={edge.path}
            stroke={edge.color}
            strokeOpacity={0.75}
            strokeWidth={edge.width}
            strokeLinecap="round"
            fill="none"
          />
        ) )}
      </G>
      <G>
        {layout.clades.map( clade => (
          <Path
            key={`clade-${clade.id}`}
            d={clade.arcPath}
            stroke={clade.color}
            strokeWidth={5}
            strokeLinecap="round"
            fill="none"
          />
        ) )}
        {layout.clades.map( clade => {
          const name = displayName( names.get( clade.id ) );
          // Narrow groups keep their band but not their name, which would
          // run into their neighbors'
          if ( !name || !cladeLabelFits( clade, name ) ) return null;
          return (
            <SvgText
              key={`clade-label-${clade.id}`}
              x={clade.labelX}
              y={clade.labelY}
              transform={`rotate(${clade.labelRotation} ${clade.labelX} ${clade.labelY})`}
              fill={clade.color}
              fontSize={CLADE_FONT_SIZE}
              fontWeight="bold"
              textAnchor="middle"
              alignmentBaseline="middle"
            >
              {name}
            </SvgText>
          );
        } )}
      </G>
      <G>
        {/* The white die-cut edge every sticker sits on */}
        {layout.leaves.map( leaf => (
          <Circle
            key={`sticker-${leaf.species.id}`}
            cx={leaf.x}
            cy={leaf.y}
            r={leaf.diameter / 2 + STICKER_BORDER}
            fill="#FFFFFF"
            stroke={leaf.species.photo
              ? "rgba(0,0,0,0.18)"
              : leaf.color}
            strokeWidth={leaf.species.photo
              ? 0.6
              : 1.2}
            strokeDasharray={leaf.species.photo
              ? undefined
              : "3 2"}
          />
        ) )}
      </G>
      <G>
        {labels.map( label => (
          <G key={`label-${label.id}`}>
            <Circle cx={label.x} cy={label.y + 4} r={2.5} fill={label.color} />
            {/* A halo in the paper's color keeps names readable over the branches */}
            <SvgText
              x={label.x}
              y={label.y}
              fontSize={label.fontSize}
              textAnchor="middle"
              stroke={PAPER}
              strokeWidth={3.5}
              strokeLinejoin="round"
              fill={PAPER}
            >
              {label.text}
            </SvgText>
            <SvgText
              x={label.x}
              y={label.y}
              fontSize={label.fontSize}
              textAnchor="middle"
              fill={INK}
              fontWeight="600"
            >
              {label.text}
            </SvgText>
          </G>
        ) )}
      </G>
    </Svg>
  );
} );

const Sticker = React.memo( ( {
  leaf,
  left,
  top,
  diameter,
}: {
  leaf: PosterLeaf;
  left: number;
  top: number;
  diameter: number;
} ) => {
  const style = {
    position: "absolute" as const,
    left,
    top,
    width: diameter,
    height: diameter,
    borderRadius: diameter / 2,
    overflow: "hidden" as const,
  };
  if ( !leaf.species.photo ) {
    // No photo the poster may use, so an outline of its group, like a sticker
    // still to collect
    return (
      <View style={style} className="items-center justify-center">
        <INatIcon
          name={leaf.species.iconicTaxonName
            ? `iconic-${leaf.species.iconicTaxonName.toLowerCase( )}`
            : "iconic-unknown"}
          size={diameter * 0.55}
          color={leaf.color}
        />
      </View>
    );
  }
  return (
    <CachedImage
      accessibilityIgnoresInvertColors
      source={{ uri: leaf.species.photo.url }}
      style={style}
      maxPixelSize={Math.max(
        MIN_STICKER_PIXELS,
        Math.ceil( leaf.diameter * STICKER_PIXELS_PER_UNIT ),
      )}
      resizeMode="cover"
    />
  );
} );

const PhotoCredits = ( {
  leaves,
  onClose,
}: {
  leaves: PosterLeaf[];
  onClose: ( ) => void;
} ) => {
  const { t } = useTranslation( );
  const { height } = useWindowDimensions( );
  const credited = useMemo( ( ) => leaves
    .filter( leaf => leaf.species.photo )
    .sort( ( a, b ) => ( a.species.commonName || a.species.name )
      .localeCompare( b.species.commonName || b.species.name ) ), [leaves] );
  return (
    <BottomSheet
      headerText={t( "PHOTO-CREDITS" )}
      onPressClose={onClose}
      maxHeight={height * 0.8}
      scrollEnabled
    >
      <View className="px-5 pb-8">
        <Body3 className="mb-4">
          {t( "Poster-photos-are-shared-under-Creative-Commons-licenses" )}
        </Body3>
        {credited.map( leaf => (
          <View key={leaf.species.id} className="mb-3">
            <Body3 className="font-semibold">
              {leaf.species.commonName
                ? `${leaf.species.commonName} (${leaf.species.name})`
                : leaf.species.name}
            </Body3>
            <Body4>{leaf.species.photo!.attribution}</Body4>
          </View>
        ) )}
      </View>
    </BottomSheet>
  );
};

// Every species matching the search as a photo sticker, sized by how often
// it's been observed and set out around a tree of life that branches from
// the center wherever the species diverge.
const PosterView = ( {
  canFetch, isConnected, queryParams, onCount,
}: Props ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation<ExploreStackScreenProps<"ExploreResults">["navigation"]>( );
  const [frame, setFrame] = useState<{ width: number; height: number } | null>( null );
  const [showCredits, setShowCredits] = useState( false );
  const zoomRef = useRef<ResumableZoomRefType>( null );
  const containerRef = useRef<React.ComponentRef<typeof View>>( null );
  const originRef = useRef( { x: 0, y: 0 } );

  const { data, isFetching, isError } = usePosterSpecies( queryParams, !!canFetch );
  const species = data?.species;
  const layout = useMemo( ( ) => layoutPoster( species || [] ), [species] );
  const nameIds = useMemo( ( ) => namedGroupIds( layout ), [layout] );
  const names = usePosterTaxonNames( nameIds, !!canFetch );

  const onLayout = useCallback( ( event: LayoutChangeEvent ) => {
    const { width, height } = event.nativeEvent.layout;
    setFrame( { width, height } );
    containerRef.current?.measureInWindow( ( x, y ) => { originRef.current = { x, y }; } );
  }, [] );

  // The poster fits the screen at the start, and zooms in until stickers are
  // at their full size
  const fit = frame
    ? Math.max( 0, Math.min( frame.width, frame.height ) - PADDING * 2 )
    : 0;
  const pixelSize = fit * RENDER_SCALE;
  const unit = layout.size > 0
    ? pixelSize / layout.size
    : 0;
  const maxScale = Math.max( 4, ( layout.size / Math.max( fit, 1 ) ) * 1.5 );

  // Taps land on the zoomed poster, so map them back to the poster's own
  // units to find the sticker under them
  const onTap = useCallback( ( event: TapGestureEvent ) => {
    const zoom = zoomRef.current;
    if ( !zoom || !frame || layout.size === 0 ) return;
    const { scale, translateX, translateY } = zoom.getState( );
    const centerX = originRef.current.x + frame.width / 2;
    const centerY = originRef.current.y + frame.height / 2;
    const fitX = ( event.absoluteX - centerX - translateX ) / scale;
    const fitY = ( event.absoluteY - centerY - translateY ) / scale;
    const x = fitX * ( layout.size / fit );
    const y = fitY * ( layout.size / fit );
    const hit = layout.leaves.find( leaf => (
      Math.hypot( leaf.x - x, leaf.y - y ) <= leaf.diameter / 2 + STICKER_BORDER
    ) );
    if ( hit ) navigation.navigate( "TaxonDetails", { id: hit.species.id } );
  }, [fit, frame, layout, navigation] );

  const renderBody = ( ) => {
    if ( !species ) {
      if ( isFetching || !canFetch ) {
        return <ActivityIndicator size={50} testID="ExplorePoster.loading" />;
      }
      if ( !isConnected || isError ) {
        return <OfflineNotice onPress={( ) => { refresh( ); }} />;
      }
    }
    if ( layout.leaves.length === 0 ) {
      return (
        <Body3 className="text-center px-5">
          {t( "No-results-found-try-different-search" )}
        </Body3>
      );
    }
    if ( fit === 0 ) return null;
    return (
      <ResumableZoom
        ref={zoomRef}
        maxScale={maxScale}
        onTap={onTap}
        extendGestures
      >
        <View style={{ width: fit, height: fit }}>
          <View
            className="absolute"
            style={{
              left: ( -fit * ( RENDER_SCALE - 1 ) ) / 2,
              top: ( -fit * ( RENDER_SCALE - 1 ) ) / 2,
              width: pixelSize,
              height: pixelSize,
              transform: [{ scale: 1 / RENDER_SCALE }],
            }}
          >
            <PosterSvg layout={layout} names={names} pixelSize={pixelSize} />
            {layout.leaves.map( leaf => {
              const diameter = leaf.diameter * unit;
              return (
                <Sticker
                  key={leaf.species.id}
                  leaf={leaf}
                  diameter={diameter}
                  left={( leaf.x + layout.size / 2 ) * unit - diameter / 2}
                  top={( leaf.y + layout.size / 2 ) * unit - diameter / 2}
                />
              );
            } )}
          </View>
        </View>
      </ResumableZoom>
    );
  };

  const total = data?.total;
  const shown = layout.leaves.length;
  useEffect( ( ) => {
    if ( typeof total === "number" ) onCount?.( total );
  }, [onCount, total] );

  return (
    <View className="flex-1" style={{ backgroundColor: PAPER }} testID="ExplorePosterView">
      {shown > 0 && ( total ?? 0 ) > shown && (
        <View className="px-5 pt-3 items-center">
          <Body4 style={{ color: INK }}>
            {t( "Poster-shows-the-X-most-observed-species", { count: shown } )}
          </Body4>
        </View>
      )}
      <View
        ref={containerRef}
        className="flex-1 items-center justify-center overflow-hidden"
        onLayout={onLayout}
        accessible={shown > 0}
        accessibilityLabel={shown > 0
          ? t( "Poster-of-X-species-arranged-by-taxonomy", { count: shown } )
          : undefined}
      >
        {renderBody( )}
      </View>
      {shown > 0 && (
        <INatIconButton
          icon="creative-commons"
          size={22}
          className="bg-white rounded-full h-[46px] w-[46px] border-[1px] border-lightGray
            absolute bottom-5 z-10 right-5"
          accessibilityLabel={t( "Photo-credits" )}
          accessibilityHint={t( "Shows-who-took-each-photo-on-the-poster" )}
          onPress={( ) => setShowCredits( true )}
          style={DROP_SHADOW}
        />
      )}
      {showCredits && (
        <PhotoCredits leaves={layout.leaves} onClose={( ) => setShowCredits( false )} />
      )}
    </View>
  );
};

export default PosterView;
