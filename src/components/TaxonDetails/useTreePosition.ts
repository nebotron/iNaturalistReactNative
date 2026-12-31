import type { TaxonTreeParams } from "navigation/types";
import {
  useCallback, useLayoutEffect, useRef, useState,
} from "react";
import type { ScrollView, View } from "react-native";

// What the header covers at the top of the page
const HEADER_HEIGHT = 64;

interface Options {
  id: number;
  // Where the taxon tree's rows were on the page this one was opened from, if it was from there
  tree?: TaxonTreeParams;
}

// How far to scroll for the tree to look like it hasn't moved. The row above the tapped one goes
// where it was, and the tapped one follows it. If that's out of view, as it can be after scrolling
// down a long list of children, the tapped one stays put instead
export const scrollYForTree = (
  { id, tree }: Options & Required<Pick<Options, "tree">>,
  rowY: ( taxonId: number ) => number | undefined,
): number | undefined => {
  const { ancestors, rowPositions } = tree;
  const scrollYToKeep = ( taxonId: number ): number | undefined => {
    const y = rowY( taxonId );
    const position = rowPositions[taxonId];
    return y === undefined || position === undefined
      ? undefined
      : Math.max( 0, y - position );
  };
  const scrollY = ancestors
    .map( ancestor => scrollYToKeep( ancestor.id ) )
    .findLast( y => y !== undefined );
  const tappedY = rowY( id );
  const isTappedVisible = scrollY !== undefined && tappedY !== undefined
    && tappedY - scrollY >= HEADER_HEIGHT;
  return isTappedVisible
    ? scrollY
    : scrollYToKeep( id ) ?? scrollY;
};

// Keeps the taxon tree at the same place on the screen from one taxon's page to the next, however
// much is above it on each, until the user scrolls
const useTreePosition = ( { id, tree }: Options ) => {
  const scrollRef = useRef<ScrollView>( null );
  const contentRef = useRef<View>( null );
  const rows = useRef( new Map<number, View>( ) );
  const currentScrollY = useRef( 0 );
  const hasUserScrolled = useRef( false );
  const keptScrollY = useRef<number | undefined>( undefined );
  const [initialScrollY, setInitialScrollY] = useState<number | undefined>( );

  const setRowRef = useCallback( ( taxonId: number, row: View | null ) => {
    if ( row ) rows.current.set( taxonId, row );
    else rows.current.delete( taxonId );
  }, [] );

  // From the top of the page's content. measureLayout calls back before it returns
  const rowY = useCallback( ( taxonId: number ) => {
    let y: number | undefined;
    if ( contentRef.current ) {
      rows.current.get( taxonId )?.measureLayout( contentRef.current, ( _left, top ) => {
        y = top;
      } );
    }
    return y;
  }, [] );

  const keepPosition = useCallback( ( ) => {
    if ( !tree || hasUserScrolled.current ) return;
    const scrollY = scrollYForTree( { id, tree }, rowY );
    if ( scrollY === undefined || scrollY === keptScrollY.current ) return;
    keptScrollY.current = scrollY;
    currentScrollY.current = scrollY;
    setInitialScrollY( scrollY );
  }, [id, rowY, tree] );

  // Before anything is drawn, so the page is never seen anywhere else. On every render, because
  // what's above the tree comes in as it loads
  useLayoutEffect( ( ) => { keepPosition( ); } );

  // Android stops short when told to scroll before the content has grown to its new height
  const onContentSizeChange = useCallback( ( ) => {
    if ( hasUserScrolled.current || !keptScrollY.current ) return;
    scrollRef.current?.scrollTo( { y: keptScrollY.current, animated: false } );
  }, [] );

  const getRowPositions = useCallback( ( ) => {
    const positions: Record<number, number> = {};
    rows.current.forEach( ( _row, taxonId ) => {
      const y = rowY( taxonId );
      if ( y !== undefined ) positions[taxonId] = y - currentScrollY.current;
    } );
    return positions;
  }, [rowY] );

  const getScrollY = useCallback( ( ) => currentScrollY.current, [] );

  const onScroll = useCallback( ( scrollY: number ) => {
    currentScrollY.current = scrollY;
  }, [] );

  const onScrollBeginDrag = useCallback( ( ) => {
    hasUserScrolled.current = true;
  }, [] );

  return {
    contentRef,
    getRowPositions,
    getScrollY,
    initialScrollY,
    keepPosition,
    onContentSizeChange,
    onScroll,
    onScrollBeginDrag,
    scrollRef,
    setRowRef,
  };
};

export default useTreePosition;
