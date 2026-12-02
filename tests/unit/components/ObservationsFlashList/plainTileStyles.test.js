import { render, screen } from "@testing-library/react-native";
import { obsImageStyles } from "components/ObservationsFlashList/ObsImage";
import { tileStyles } from "components/ObservationsFlashList/ObsImagePreview";
import { groupPhotoStyles } from "components/PhotoImporter/GroupPhotoImage";
import { View } from "components/styledComponents";
import React from "react";
import { processColor, StyleSheet } from "react-native";

// The photo grid tiles draw with plain styles and cssInterop={false} instead
// of classNames. Each must come out exactly as NativeWind resolved the
// classes it replaced, caller styles still winning over it.
const CALLER_STYLE = { width: 50, height: 60 };

const normalized = style => Object.fromEntries(
  Object.entries( StyleSheet.flatten( style ) ).map( ( [key, value] ) => [
    key,
    /color/i.test( key )
      ? processColor( value )
      : value,
  ] ),
);

const resolveClassName = className => {
  render( <View testID="probe" className={className} style={CALLER_STYLE} /> );
  const style = normalized( screen.getByTestId( "probe" ).props.style );
  screen.unmount( );
  return style;
};

const cases = [
  ["overflow-hidden relative w-full h-full", [tileStyles.squareContainer]],
  [
    "flex items-center justify-center rounded-full absolute top-2.5 right-2.5 "
      + "bg-white w-[24px] h-[24px]",
    [tileStyles.selectable, tileStyles.selectableSelected],
  ],
  [
    "flex items-center justify-center rounded-full absolute top-2.5 right-2.5 "
      + "w-[24px] h-[24px] border-2 border-white",
    [tileStyles.selectable, tileStyles.selectableUnselected],
  ],
  ["absolute right-0 p-2 top-0", [tileStyles.photoCount, tileStyles.top0]],
  ["absolute right-0 p-2 bottom-0", [tileStyles.photoCount, tileStyles.bottom0]],
  ["absolute right-1 top-1", [tileStyles.photoCountSmall, tileStyles.top1]],
  ["absolute right-1 bottom-1", [tileStyles.photoCountSmall, tileStyles.bottom1]],
  ["absolute w-full h-full", [tileStyles.fill]],
  ["absolute left-0 top-0", [tileStyles.soundButton, tileStyles.top0]],
  ["absolute left-0 bottom-0", [tileStyles.soundButton, tileStyles.bottom0]],
  ["absolute left-1 bottom-1", [tileStyles.soundIconSmall]],
  ["absolute left-0 top-0 p-1 p-2", [tileStyles.soundIcon]],
  ["h-full", [tileStyles.fullHeight]],
  ["grow aspect-square relative overflow-hidden", [obsImageStyles.container]],
  ["absolute w-full h-full", [obsImageStyles.fill]],
  ["absolute w-full h-full bg-white opacity-50", [obsImageStyles.opaque]],
  ["relative", [groupPhotoStyles.relative]],
  ["absolute bottom-2 left-2 flex-row gap-2 z-20", [groupPhotoStyles.actionButtons]],
  [
    "absolute inset-0 border-4 border-inatGreen items-end p-1 z-10",
    [groupPhotoStyles.selectedOverlay],
  ],
  ["absolute bottom-0 w-full z-10", [groupPhotoStyles.carouselDots]],
];

describe( "plain tile styles", ( ) => {
  it.each( cases )( "match \"%s\"", ( className, styles ) => {
    expect( normalized( [...styles, CALLER_STYLE] ) ).toEqual( resolveClassName( className ) );
  } );
} );
