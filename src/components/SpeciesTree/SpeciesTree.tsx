import { useNetInfo } from "@react-native-community/netinfo";
import { useNavigation } from "@react-navigation/native";
import { fetchObservedTaxonomy } from "api/observations";
import { fetchTaxaBasics } from "api/taxa";
import {
  ActivityIndicator,
  Body1,
  Body3,
} from "components/SharedComponents";
import { ScreenShell } from "components/SharedComponents/ViewWrapper";
import { View } from "components/styledComponents";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import TaxonTreeRow from "components/TaxonDetails/TaxonTreeRow";
import type { TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import { MY_OBSERVATIONS_ACTION, useMyObservations } from "providers/MyObservationsContext";
import React, { useEffect, useMemo, useState } from "react";
import type { ListRenderItem } from "react-native";
import { FlatList } from "react-native";
import Taxon from "realmModels/Taxon";
import { log } from "sharedHelpers/logger";
import type { ObservedTaxonNode, SpeciesTreeRow } from "sharedHelpers/taxonTree";
import { buildSpeciesTree, flattenSpeciesTree, idsToExpand } from "sharedHelpers/taxonTree";
import {
  useAuthenticatedQueries,
  useAuthenticatedQuery,
  useCurrentUser,
  useTranslation,
} from "sharedHooks";
import useTaxonNameParams from "sharedHooks/useTaxonNameParams";

import localSpeciesTree from "./localSpeciesTree";

const { useRealm } = RealmContext;

const logger = log.extend( "SpeciesTree" );

// The most ids the API's /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

type SearchableTaxon = TreeTaxon & { iconic_taxon_name?: string };

const NO_TAXA: ObservedTaxonNode[] = [];

// Everything the user has observed, as a tree they can open branch by branch
const SpeciesTree = ( ) => {
  const { t } = useTranslation( );
  const realm = useRealm( );
  const navigation = useNavigation<TabStackScreenProps<"SpeciesTree">["navigation"]>( );
  const { isConnected } = useNetInfo( );
  const currentUser = useCurrentUser( );
  const { dispatch } = useMyObservations( );
  const nameParams = useTaxonNameParams( );
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>( new Set( ) );
  const [localTaxa, setLocalTaxa] = useState<ObservedTaxonNode[] | null>( null );

  const { data: remoteTaxa, isError } = useAuthenticatedQuery(
    ["fetchObservedTaxonomy", "speciesTree", currentUser?.id],
    optsWithAuth => fetchObservedTaxonomy( {
      user_id: currentUser?.id,
      fields: {
        id: true,
        name: true,
        parent_id: true,
        rank: true,
        rank_level: true,
      },
    }, optsWithAuth ),
    { enabled: !!currentUser },
  );

  // Only the observations on this device, so for when the full list can't be had
  const usesLocalTaxa = !currentUser || ( !remoteTaxa && ( isError || isConnected === false ) );
  useEffect( ( ) => {
    if ( !usesLocalTaxa ) return;
    let cancelled = false;
    localSpeciesTree( realm )
      .then( taxa => { if ( !cancelled ) setLocalTaxa( taxa ); } )
      .catch( error => {
        logger.error( "Couldn't build the species tree from local observations", error );
        if ( !cancelled ) setLocalTaxa( NO_TAXA );
      } );
    // eslint-disable-next-line consistent-return
    return ( ) => { cancelled = true; };
  }, [realm, usesLocalTaxa] );

  const taxa = usesLocalTaxa
    ? localTaxa
    : remoteTaxa;
  const tree = useMemo( ( ) => buildSpeciesTree( taxa ?? NO_TAXA ), [taxa] );
  const rows = useMemo( ( ) => flattenSpeciesTree( tree, expandedIds ), [tree, expandedIds] );

  // Common names and photos, only for what's been opened, a branch at a time so opening one
  // more doesn't change the requests for the others
  const idBatches = useMemo( ( ) => {
    const branches = [
      tree.rootIds,
      ...[...expandedIds].map( id => tree.nodes.get( id )?.childIds ?? [] ),
    ];
    return branches.flatMap( ids => {
      const batches: number[][] = [];
      for ( let i = 0; i < ids.length; i += TAXA_PER_REQUEST ) {
        batches.push( ids.slice( i, i + TAXA_PER_REQUEST ) );
      }
      return batches;
    } );
  }, [expandedIds, tree] );
  const batchResults = useAuthenticatedQueries<TreeTaxon[]>( {
    queries: idBatches.map( ids => ( {
      queryKey: ["fetchTaxaBasics", ids, nameParams],
      queryFn: optsWithAuth => fetchTaxaBasics( ids, optsWithAuth, nameParams ),
    } ) ),
  } );
  const namedTaxa = new Map<number, TreeTaxon>( );
  batchResults.forEach( ( { data } ) => {
    if ( Array.isArray( data ) ) data.forEach( taxon => namedTaxa.set( taxon.id, taxon ) );
  } );

  const toggle = ( taxonId: number ) => setExpandedIds( previous => {
    const next = new Set( previous );
    if ( !next.delete( taxonId ) ) {
      idsToExpand( tree, taxonId ).forEach( id => next.add( id ) );
    }
    return next;
  } );

  const searchMyObservations = ( taxon: SearchableTaxon ) => {
    dispatch( {
      type: MY_OBSERVATIONS_ACTION.SET_TAXON_SEARCH,
      searchTaxon: {
        id: taxon.id,
        name: taxon.name || "",
        preferredCommonName: taxon.preferred_common_name,
        iconUri: taxon.default_photo?.url ?? undefined,
        iconicTaxonName: taxon.iconic_taxon_name,
      },
      rememberPrevious: true,
    } );
    navigation.popTo( "ObsList" );
  };

  const renderRow: ListRenderItem<SpeciesTreeRow> = ( { item: { node, depth } } ) => {
    const { taxon, childIds, speciesCount } = node;
    const namedTaxon: SearchableTaxon = namedTaxa.get( taxon.id )
      ?? Taxon.mapRealmToPojo( realm.objectForPrimaryKey( "Taxon", taxon.id ) )
      ?? taxon;
    return (
      <TaxonTreeRow
        countLabel={childIds.length > 0
          ? t( "X-Species", { count: speciesCount } )
          : undefined}
        currentUser={currentUser}
        depth={depth}
        expandable={childIds.length > 0}
        expanded={expandedIds.has( taxon.id )}
        // Signed out there's no searching My Observations, the same as from a species card
        onPressTaxon={id => ( currentUser
          ? searchMyObservations( namedTaxon )
          : navigation.push( "TaxonDetails", { id } ) )}
        onToggle={toggle}
        taxon={namedTaxon}
      />
    );
  };

  if ( !taxa ) {
    return (
      <ScreenShell>
        <View className="flex-1 justify-center"><ActivityIndicator /></View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell testID="SpeciesTree">
      <FlatList
        data={rows}
        // What rows show beyond `data`
        extraData={batchResults}
        keyExtractor={( { node } ) => String( node.taxon.id )}
        renderItem={renderRow}
        contentContainerClassName="px-2 py-3"
        ListHeaderComponent={currentUser && usesLocalTaxa
          ? <Body3 className="p-3">{t( "Showing-only-observations-on-this-device" )}</Body3>
          : null}
        ListEmptyComponent={(
          <Body1 className="p-5 text-center">
            {t( "You-havent-observed-any-species-yet" )}
          </Body1>
        )}
      />
    </ScreenShell>
  );
};

export default SpeciesTree;
