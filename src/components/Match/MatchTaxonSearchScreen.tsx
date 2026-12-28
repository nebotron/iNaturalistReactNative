import { useNavigation } from "@react-navigation/native";
import type { ApiTaxon } from "api/types";
import {
  TaxonResult,
  TaxonSearch,
} from "components/SharedComponents";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useState,
} from "react";
import { Keyboard } from "react-native";
import saveObservation from "sharedHelpers/saveObservation";
import { useTaxonSearch, useTranslation } from "sharedHooks";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import { FeatureFlag } from "stores/createFeatureFlagSlice";
import useStore from "stores/useStore";

const { useRealm } = RealmContext;

const MatchTaxonSearchScreen = ( ) => {
  const [taxonQuery, setTaxonQuery] = useState( "" );
  // null until a choice is made; a choice of Unknown has no taxon
  const [selection, setSelection] = useState<{ taxon?: ApiTaxon } | null>( null );
  const {
    taxa, isLoading, addRecentTaxon,
  } = useTaxonSearch( taxonQuery );
  const { t } = useTranslation( );
  const realm = useRealm( );
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"MatchTaxonSearchScreen">["navigation"] &
    TabStackScreenProps<"MatchTaxonSearchScreen">["navigation"]
  >( );
  const matchV2Enabled = useFeatureFlag( FeatureFlag.MatchV2Enabled );

  const getCurrentObservation = useStore( state => state.getCurrentObservation );
  const cameraRollUris = useStore( state => state.cameraRollUris );
  const updateObservationKeys = useStore( state => state.updateObservationKeys );

  // This effect is largely lifted from useNavigateWithTaxonSelected, which
  // seems fairly specific to Suggestions
  useEffect( ( ) => {
    if ( selection === null ) { return; }
    saveObservation( getCurrentObservation(), cameraRollUris, realm, {
      locationInBackground: true,
    } )
      .then( ( ) => navigation.navigate( "TabNavigator", {
        screen: "ObservationsTab",
        params: {
          screen: "ObsList",
        },
      } ) );

    setSelection( null );
  }, [
    cameraRollUris,
    getCurrentObservation,
    navigation,
    realm,
    selection,
  ] );

  // Match V2 shows the person's pick before they save it
  const chooseTaxon = useCallback( ( taxon: ApiTaxon ) => {
    addRecentTaxon( taxon );
    updateObservationKeys( {
      owners_identification_from_vision: false,
      taxon,
    } );
    if ( !matchV2Enabled ) {
      setSelection( { taxon } );
      return;
    }
    // Android can leave the keyboard covering the screen it returns to
    Keyboard.dismiss( );
    navigation.popTo( "Match", undefined, { merge: true } );
  }, [addRecentTaxon, matchV2Enabled, navigation, updateObservationKeys] );

  const renderTaxonResult = useCallback(
    // no-unused-prop-types failing for components defined at runtime seems to
    // be a bug. These props are clearly used
    // eslint-disable-next-line react/no-unused-prop-types
    ( { item: taxon, index }: { item: ApiTaxon; index: number } ) => (
      <TaxonResult
        accessibilityHint={t( "Chooses-taxon" )}
        fetchRemote={false}
        first={index === 0}
        handleTaxonOrEditPress={() => chooseTaxon( taxon )}
        hideNavButtons
        taxon={taxon}
        testID={`Search.taxa.${taxon.id}`}
      />
    ),
    [chooseTaxon, t],
  );

  // There's no pick for Match V2 to show, so this saves right away there too
  const chooseUnknown = useCallback( ( ) => {
    updateObservationKeys( {
      owners_identification_from_vision: false,
      taxon: undefined,
    } );
    setSelection( {} );
  }, [updateObservationKeys] );

  return (
    <TaxonSearch
      focusAfterTransition
      isLoading={isLoading}
      onSelectUnknown={chooseUnknown}
      query={taxonQuery}
      renderItem={renderTaxonResult}
      setQuery={setTaxonQuery}
      taxa={taxa}
    />
  );
};

export default MatchTaxonSearchScreen;
