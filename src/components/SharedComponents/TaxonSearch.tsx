import type { ParamListBase } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import EmptySearchResults from "components/Explore/SearchScreens/EmptySearchResults";
import IconicTaxonIcon from "components/SharedComponents/IconicTaxonIcon";
import SearchBar from "components/SharedComponents/SearchBar";
import Body1 from "components/SharedComponents/Typography/Body1";
import { ScreenShell } from "components/SharedComponents/ViewWrapper";
import { Pressable, View } from "components/styledComponents";
import { useStackHost } from "navigation/StackHostContext";
import React, {
  useEffect, useEffectEvent, useMemo, useRef, useState,
} from "react";
import type { ListRenderItem, TextInput } from "react-native";
import { FlatList, Keyboard } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RealmTaxon } from "realmModels/types";
import { useKeyboardInfo, useTranslation } from "sharedHooks";
import { getShadow } from "styles/global";

const DROP_SHADOW = getShadow( {
  offsetHeight: 4,
} );

const EMPTY_TAXA: RealmTaxon[] = [];

// Typing at least this much of "unknown" offers it as a choice, so short
// queries like "u" don't put it above every result
const MIN_UNKNOWN_QUERY_LENGTH = 3;

const normalizeQuery = ( text: string ) => text.trim( ).toLocaleLowerCase( );

// Whether the query is the start of the word "unknown", in English or the
// user's language
const queryMatchesUnknown = ( query: string, unknownLabel: string ) => {
  const cleanedQuery = normalizeQuery( query );
  if ( cleanedQuery.length < MIN_UNKNOWN_QUERY_LENGTH ) return false;
  return [unknownLabel, "unknown"]
    .some( label => normalizeQuery( label ).startsWith( cleanedQuery ) );
};

interface Props {
  query?: string;
  setQuery: ( newQuery: string ) => void;
  // Delay focusing (and thus showing the keyboard for) the search input
  // until the screen's push/fade transition finishes, instead of focusing
  // on mount, which makes the transition janky. Only meaningful when this
  // component is rendered as its own navigation screen.
  focusAfterTransition?: boolean;
  isLoading?: boolean;
  // When provided, searching for "unknown" offers an Unknown row that calls
  // this, so the observation can be explicitly left without a taxon
  onSelectUnknown?: ( ) => void;
  // Accessibility hint for the Unknown row, for screens where it means
  // something other than leaving an observation without a taxon
  unknownAccessibilityHint?: string;
  renderItem: ListRenderItem<RealmTaxon>;
  taxa: RealmTaxon[];
}

const TaxonSearch = ( {
  focusAfterTransition = false,
  isLoading = false,
  onSelectUnknown,
  query = "",
  renderItem,
  setQuery,
  taxa = EMPTY_TAXA,
  unknownAccessibilityHint,
}: Props ) => {
  const { t } = useTranslation( );
  const { hasBottomTabBar } = useStackHost( );
  const { bottom } = useSafeAreaInsets( );
  const paddingBottom = !hasBottomTabBar
    ? bottom
    : 0;
  const { keyboardHeight, keyboardShown } = useKeyboardInfo( );
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>( );
  const searchInputRef = useRef<TextInput>( null );
  // Freeze the results while a finger is down. Online results replace local
  // ones whenever they arrive, and if that happens mid-tap the row under the
  // finger unmounts or moves and the tap is lost, so it took a second tap
  const [heldTaxa, setHeldTaxa] = useState<RealmTaxon[] | null>( null );

  useEffect( ( ) => ( ) => {
    searchInputRef.current?.blur( );
    Keyboard.dismiss( );
  }, [] );

  // onTransitionEnd here is defined as an effectEvent so that the listener
  // is not redefined when `query` changes which would otherwise be an effect dep
  // https://react.dev/reference/react/useEffectEvent#using-an-event-in-an-effect
  const onTransitionEnd = useEffectEvent( ( e: { data: { closing: boolean } } ) => {
    // the "closing" data is signaling this _is_ basically closing, i.e., "we're done"
    if ( !e.data?.closing && query === "" ) {
      searchInputRef.current?.focus( );
    }
  } );

  useEffect( ( ) => {
    if ( !focusAfterTransition ) {
      return ( ) => {};
    }
    const unsubscribeTransitionEnd = navigation.addListener(
      "transitionEnd",
      onTransitionEnd,
    );
    return unsubscribeTransitionEnd;
  }, [focusAfterTransition, navigation] );

  const showUnknown = !!onSelectUnknown
    && queryMatchesUnknown( query, t( "Unknown--taxon" ) );

  const unknownHeader = showUnknown
    ? (
      <Pressable
        className="flex-row items-center px-4 py-3 border-y-[1px] border-lightGray"
        onPress={( ) => {
          searchInputRef.current?.blur( );
          Keyboard.dismiss( );
          onSelectUnknown?.( );
        }}
        accessibilityRole="button"
        accessibilityLabel={t( "Unknown--taxon" )}
        accessibilityHint={unknownAccessibilityHint
          ?? t( "Leaves-this-observation-without-a-taxon" )}
        testID="Search.taxa.unknown"
      >
        <IconicTaxonIcon imageClassName="w-[62px] h-[62px]" />
        <Body1 className="ml-3">{t( "Unknown--taxon" )}</Body1>
      </Pressable>
    )
    : null;

  const emptyListComponent = useMemo( ( ) => (
    query.length > 0 && !showUnknown
      ? (
        <EmptySearchResults
          isLoading={isLoading}
          searchQuery="does it matter?"
          skipOfflineNotice
        />
      )
      : null
  ), [query.length, isLoading, showUnknown] );

  // Make sure all of the results can be scrolled to even with the keyboard
  // up
  const footerComponent = ( ) => (
    keyboardShown
      ? <View style={{ paddingBottom: paddingBottom + keyboardHeight }} />
      : <View style={{ paddingBottom }} />
  );

  return (
    <ScreenShell>
      <View
        className="bg-white px-6 pt-2 pb-[21px]"
        style={DROP_SHADOW}
      >
        <SearchBar
          handleTextChange={setQuery}
          value={query}
          testID="SearchTaxon"
          autoFocus={!focusAfterTransition && query === ""}
          input={searchInputRef}
        />
      </View>
      <FlatList
        // "always" does not dismiss the IME; dismiss manually on leave/select.
        keyboardShouldPersistTaps="always"
        data={heldTaxa || taxa}
        onTouchStart={( ) => setHeldTaxa( taxa )}
        onTouchEnd={( ) => setHeldTaxa( null )}
        onTouchCancel={( ) => setHeldTaxa( null )}
        renderItem={renderItem}
        keyExtractor={taxon => String( taxon.id )}
        ListHeaderComponent={unknownHeader}
        ListEmptyComponent={emptyListComponent}
        ListFooterComponent={footerComponent}
      />
    </ScreenShell>
  );
};

export default TaxonSearch;
