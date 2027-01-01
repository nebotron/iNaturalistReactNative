import type { ApiTaxon } from "api/types";
import classnames from "classnames";
import { INatIcon } from "components/SharedComponents";
import DisplayTaxonName from "components/SharedComponents/DisplayTaxonName";
import { Pressable, View } from "components/styledComponents";
import type { Ref } from "react";
import React, {
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "sharedHooks";

// How long after the photo renders before the taxon name appears, so the name
// never beats the image it describes onto the screen.
const TAXON_DELAY_MS = 100;

interface Props {
  taxon?: ApiTaxon;
  // Whether the taxon is the CV's suggestion, rather than the community's
  fromCV: boolean;
  // Whether there's a photo to wait for. Without one (sound-only or no
  // evidence), the taxon shows right away.
  hasPhoto: boolean;
  // Call this once the photo has loaded, or failed to
  photoLoadedRef: Ref<( ) => void>;
  onPress: ( ) => void;
}

// The taxon under IdentifyView's photo, from an ID or the CV, whatever its rank:
// tap for its details. Hidden while the photo loads, and for a beat after it
// renders. It keeps track of that itself, since in IdentifyView's state each
// change drew the whole screen again (about 80 components).
const IdentifyTaxon = ( {
  taxon, fromCV, hasPhoto, photoLoadedRef, onPress,
}: Props ) => {
  const { t } = useTranslation( );
  const [shown, setShown] = useState( !hasPhoto );
  const timer = useRef<ReturnType<typeof setTimeout> | null>( null );
  useImperativeHandle( photoLoadedRef, ( ) => ( ) => {
    if ( timer.current ) clearTimeout( timer.current );
    timer.current = setTimeout( ( ) => setShown( true ), TAXON_DELAY_MS );
  }, [] );
  useEffect( ( ) => ( ) => {
    if ( timer.current ) clearTimeout( timer.current );
  }, [] );

  return (
    // Hidden with opacity rather than unmounted, so the layout doesn't shift as
    // it appears
    <View
      className={classnames(
        "px-4 py-2 items-center justify-center",
        { "opacity-0": !shown },
      )}
      pointerEvents={shown
        ? "auto"
        : "none"}
      accessibilityElementsHidden={!shown}
    >
      {!!taxon?.id && (
        <Pressable
          className="flex-row items-center gap-x-2"
          accessibilityRole="button"
          accessibilityLabel={t( "View-taxon" )}
          onPress={onPress}
        >
          {/* Flag taxa sourced from the CV detector rather than the
              community, using the same sparkly icon used elsewhere. */}
          {fromCV && <INatIcon name="sparkly-label" size={18} />}
          <DisplayTaxonName taxon={taxon} showOneNameOnly />
        </Pressable>
      )}
    </View>
  );
};

export default memo( IdentifyTaxon );
