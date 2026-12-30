import { useNavigation } from "@react-navigation/native";
import {
  Body1, Body3, List2, SearchBar,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React, { useMemo, useState } from "react";
import { FlatList } from "react-native";
import { useTranslation } from "sharedHooks";

import type { AudioIdSpecies } from "./audioIdModel";
import { hasTaxon } from "./audioIdModel";
import useAudioIdSession from "./audioIdSession";

// Every taxon Audio ID is currently listening for, searchable by name.
const AudioIdTaxa = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation( );
  const setup = useAudioIdSession( state => state.setup );
  const [query, setQuery] = useState( "" );
  const filtered = useMemo( ( ) => {
    const q = query.trim( ).toLowerCase( );
    const listed = new Set<number>( );
    // Most likely at the user's place and week first, and each taxon once,
    // though the model can have several outputs for it.
    return ( setup?.species || [] )
      .map( ( sp, i ) => ( { sp, p: setup?.occurrence?.[i] ?? -1 } ) )
      .filter( ( { sp } ) => !q
        || sp.commonName.toLowerCase( ).includes( q )
        || sp.name.toLowerCase( ).includes( q ) )
      .sort( ( a, b ) => b.p - a.p || a.sp.commonName.localeCompare( b.sp.commonName ) )
      .map( ( { sp } ) => sp )
      .filter( sp => !listed.has( sp.taxonId ) && listed.add( sp.taxonId ) );
  }, [setup, query] );

  const renderItem = ( { item }: { item: AudioIdSpecies } ) => (
    <Pressable
      disabled={!hasTaxon( item )}
      accessibilityRole="button"
      accessibilityHint={t( "Opens-the-species-page" )}
      className="py-2 px-5 border-b border-lightGray"
      onPress={( ) => navigation.navigate( "TaxonDetails", {
        id: item.taxonId, fromAudioId: true,
      } )}
    >
      <Body1>{item.commonName}</Body1>
      <List2 className="italic">{item.name}</List2>
    </Pressable>
  );

  return (
    <View className="bg-white flex-1">
      <View className="px-5 py-3">
        <SearchBar
          autoFocus={false}
          value={query}
          handleTextChange={setQuery}
          clearSearch={( ) => setQuery( "" )}
          placeholder={t( "Search" )}
        />
      </View>
      <FlatList
        data={filtered}
        keyExtractor={item => String( item.taxonId )}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Body3 className="px-5 py-2">{t( "No-results-found" )}</Body3>}
      />
    </View>
  );
};

export default AudioIdTaxa;
