import type { FlashListRef } from "@shopify/flash-list";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import useStore from "stores/useStore";

// Observations a sync skips move to the top of the list. The list holds its scroll position when
// items are added above it, so without this they'd arrive out of sight.
const useScrollToSkippedUploads = <T>( listRef: RefObject<FlashListRef<T> | null> ) => {
  const skippedUploadUuids = useStore( state => state.skippedUploadUuids );
  const previousUuids = useRef( skippedUploadUuids );

  useEffect( ( ) => {
    const previous = new Set( previousUuids.current );
    previousUuids.current = skippedUploadUuids;
    if ( skippedUploadUuids.some( uuid => !previous.has( uuid ) ) ) {
      listRef.current?.scrollToOffset( { animated: true, offset: 0 } );
    }
  }, [listRef, skippedUploadUuids] );
};

export default useScrollToSkippedUploads;
