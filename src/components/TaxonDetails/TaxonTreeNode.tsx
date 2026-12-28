import { useNetInfo } from "@react-native-community/netinfo";
import { fetchObservedTaxonomy } from "api/observations";
import type { TaxonChild } from "api/taxa";
import { fetchTaxonChildren, sortTaxonChildren } from "api/taxa";
import {
  ActivityIndicator,
  Body3,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React, { useMemo, useState } from "react";
import type { UserPojo } from "realmModels/User";
import { DEFAULT_NEARBY_RADIUS_KM } from "sharedHelpers/nearbyRadius";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useAuthenticatedQuery, useTranslation } from "sharedHooks";

import type { TreeTaxon } from "./TaxonTreeRow";
import TaxonTreeRow, { treeIndent } from "./TaxonTreeRow";

const SPECIES_LEVEL = 10;

// Some genera hold hundreds of species and this isn't in a virtualized list, so they come in
// batches
const CHILDREN_PER_BATCH = 20;

export type TaxonTreeFilter = "all" | "seen" | "nearby";

// What every node in one tree shares
export interface TaxonTreeContext {
  currentTaxonId: number;
  // The taxa directly in the current taxon, which came along with it
  currentTaxonChildren?: TaxonChild[];
  currentUser: UserPojo | null;
  expandedIds: ReadonlySet<number>;
  filter: TaxonTreeFilter;
  nameParams: { locale?: string; place_id?: number };
  // Rounded, only once it's needed for the nearby filter and known
  nearbyLocation?: { latitude: number; longitude: number };
  navigateToTaxonDetails: ( taxonId: number ) => void;
  onToggle: ( taxonId: number ) => void;
  showAllRanks: boolean;
}

interface Props {
  context: TaxonTreeContext;
  depth: number;
  // The rest of the way down to the current taxon, when this is one of its ancestors
  path: TreeTaxon[];
  taxon: TreeTaxon & Pick<TaxonChild, "observations_count">;
}

const toIdSet = ( taxa: { id: number }[] | undefined ) => (
  Array.isArray( taxa )
    ? new Set( taxa.map( ( { id } ) => id ) )
    : undefined
);

// It and TaxonTreeNode draw each other, so one has to come first
/* eslint-disable no-use-before-define */
const TaxonTreeChildren = ( {
  context, depth, path, taxon,
}: Props ) => {
  const { t } = useTranslation( );
  const { isConnected } = useNetInfo( );
  const [shownCount, setShownCount] = useState( CHILDREN_PER_BATCH );
  const {
    currentTaxonChildren, currentTaxonId, currentUser, filter, nameParams, nearbyLocation,
  } = context;

  const knownChildren = taxon.id === currentTaxonId
    ? currentTaxonChildren
    : undefined;
  const childrenQuery = useAuthenticatedQuery(
    ["fetchTaxonChildren", taxon.id, nameParams],
    optsWithAuth => fetchTaxonChildren( taxon.id, nameParams, optsWithAuth ),
    { enabled: !knownChildren },
  );
  // Which of them the user has observed: marked, as well as filtered by
  const seenQuery = useAuthenticatedQuery(
    ["fetchObservedTaxonomy", "seen", taxon.id, currentUser?.id],
    optsWithAuth => fetchObservedTaxonomy( {
      taxon_id: taxon.id,
      user_id: currentUser?.id,
      fields: { id: true },
    }, optsWithAuth ),
    { enabled: !!currentUser },
  );
  const nearbyQuery = useAuthenticatedQuery(
    ["fetchObservedTaxonomy", "nearby", taxon.id, nearbyLocation],
    optsWithAuth => fetchObservedTaxonomy( {
      taxon_id: taxon.id,
      lat: nearbyLocation?.latitude,
      lng: nearbyLocation?.longitude,
      radius: DEFAULT_NEARBY_RADIUS_KM,
      fields: { id: true },
    }, optsWithAuth ),
    { enabled: filter === "nearby" && !!nearbyLocation },
  );
  const seenIds = useMemo( ( ) => toIdSet( seenQuery.data ), [seenQuery.data] );
  const nearbyIds = useMemo( ( ) => toIdSet( nearbyQuery.data ), [nearbyQuery.data] );

  let filterQuery: typeof seenQuery | undefined;
  let filterIds: Set<number> | undefined;
  if ( filter === "seen" ) {
    filterQuery = seenQuery;
    filterIds = seenIds;
  } else if ( filter === "nearby" ) {
    filterQuery = nearbyQuery;
    filterIds = nearbyIds;
  }

  const children = useMemo( ( ) => {
    const fetched = knownChildren ?? childrenQuery.data;
    return Array.isArray( fetched )
      ? sortTaxonChildren( fetched )
      : undefined;
  }, [childrenQuery.data, knownChildren] );

  // The way to the current taxon stays, first and whatever the filter, so it's never lost
  // among its relatives
  const [pathTaxon, ...restOfPath] = path;
  const pathChild = pathTaxon && ( children?.find( ( { id } ) => id === pathTaxon.id ) );
  const others = children?.filter( ( { id } ) => (
    id !== pathTaxon?.id && ( filter === "all" || filterIds?.has( id ) )
  ) );
  const isWaiting = !children || ( filter !== "all" && !filterIds );
  const failed = ( !children && childrenQuery.isError ) || ( !filterIds && filterQuery?.isError );
  const messageStyle = { paddingLeft: treeIndent( depth ) + 30 };

  const renderRest = ( ) => {
    if ( isWaiting && ( failed || isConnected === false ) ) {
      return (
        <Pressable
          accessibilityRole="button"
          className="py-3"
          style={messageStyle}
          onPress={( ) => {
            if ( !children ) childrenQuery.refetch( );
            if ( !filterIds ) filterQuery?.refetch( );
          }}
        >
          <Body3>{t( "Couldnt-load-these-taxa-Tap-to-try-again" )}</Body3>
        </Pressable>
      );
    }
    if ( isWaiting ) {
      return (
        <View className="py-3 items-start" style={messageStyle}>
          <ActivityIndicator size={20} />
        </View>
      );
    }
    if ( !others?.length ) {
      return filter === "all"
        ? null
        : (
          <Body3 className="py-3" style={messageStyle}>
            {filter === "seen"
              ? t( "You-havent-seen-any-others-here" )
              : t( "No-others-found-nearby" )}
          </Body3>
        );
    }
    const hiddenCount = others.length - shownCount;
    return (
      <>
        {others.slice( 0, shownCount ).map( child => (
          <TaxonTreeNode
            key={child.id}
            context={context}
            depth={depth}
            path={[]}
            seen={seenIds?.has( child.id )}
            taxon={child}
          />
        ) )}
        {hiddenCount > 0 && (
          <Pressable
            accessibilityRole="button"
            className="py-3"
            style={messageStyle}
            onPress={( ) => setShownCount( count => count + CHILDREN_PER_BATCH )}
          >
            <Body3 className="underline">
              {t( "Show-X-more", { count: Math.min( hiddenCount, CHILDREN_PER_BATCH ) } )}
            </Body3>
          </Pressable>
        )}
      </>
    );
  };

  return (
    <>
      {pathTaxon && (
        <TaxonTreeNode
          key={pathTaxon.id}
          context={context}
          depth={depth}
          path={restOfPath}
          seen={seenIds?.has( pathTaxon.id )}
          taxon={{ ...pathTaxon, observations_count: pathChild?.observations_count }}
        />
      )}
      {renderRest( )}
    </>
  );
};

/* eslint-enable no-use-before-define */

// A taxon and whatever of the tree is showing beneath it
const TaxonTreeNode = ( {
  context, depth, path, seen, taxon,
}: Props & { seen?: boolean } ) => {
  const { t } = useTranslation( );
  const isCurrentTaxon = taxon.id === context.currentTaxonId;
  const expandable = isCurrentTaxon
    ? !!context.currentTaxonChildren?.length
    // Few species have subspecies, and nothing here says which
    : typeof taxon.rank_level !== "number" || taxon.rank_level > SPECIES_LEVEL;
  const expanded = expandable && context.expandedIds.has( taxon.id );

  // Closed, an ancestor still leads to the current taxon, by way of the main ranks only unless
  // they're all wanted
  const nextIndex = path.findIndex( ( step, index ) => (
    context.showAllRanks || index === path.length - 1 || !isMinorRank( step )
  ) );

  return (
    <>
      <TaxonTreeRow
        countLabel={taxon.observations_count
          ? t( "Intl-number", { val: taxon.observations_count } )
          : undefined}
        currentUser={context.currentUser}
        depth={depth}
        expandable={expandable}
        expanded={expanded}
        isCurrentTaxon={isCurrentTaxon}
        navigateToTaxonDetails={context.navigateToTaxonDetails}
        onToggle={context.onToggle}
        seen={seen}
        taxon={taxon}
      />
      {expanded && (
        <TaxonTreeChildren context={context} depth={depth + 1} path={path} taxon={taxon} />
      )}
      {!expanded && nextIndex >= 0 && (
        <TaxonTreeNode
          key={path[nextIndex].id}
          context={context}
          depth={depth + 1}
          path={path.slice( nextIndex + 1 )}
          taxon={path[nextIndex]}
        />
      )}
    </>
  );
};

export default TaxonTreeNode;
