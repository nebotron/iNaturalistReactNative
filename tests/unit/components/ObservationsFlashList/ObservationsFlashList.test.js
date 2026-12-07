import { act, screen } from "@testing-library/react-native";
import ObservationsFlashList from "components/ObservationsFlashList/ObservationsFlashList";
import React from "react";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const mockRenderedUuids = [];
const mockPropsByUuid = {};

jest.mock( "components/ObservationsFlashList/ObsPressable", ( ) => {
  const { Text } = jest.requireActual( "react-native" );
  return function MockObsPressable( props ) {
    mockRenderedUuids.push( props.uuid );
    mockPropsByUuid[props.uuid] = props;
    return <Text>{props.uuid}</Text>;
  };
} );

const data = [{ uuid: "obs-a" }, { uuid: "obs-b" }];

const renderList = ( ) => renderComponent(
  <ObservationsFlashList
    data={data}
    explore={false}
    handlePullToRefresh={jest.fn( )}
    handleIndividualUploadPress={jest.fn( )}
    isConnected
    layout="list"
    obsListKey="test"
    onEndReached={jest.fn( )}
    testID="ObservationsFlashList.test"
  />,
);

describe( "ObservationsFlashList", ( ) => {
  beforeEach( ( ) => {
    mockRenderedUuids.length = 0;
    useStore.setState( { uploadQueue: [], totalUploadProgress: [] } );
  } );

  // My Observations stays mounted under the bulk ID flow, where every species
  // picked starts an upload, so a progress tick re-rendering every visible cell
  // held up the next tap
  it( "re-renders only the cell whose upload progressed", async ( ) => {
    renderList( );
    expect( await screen.findByText( "obs-b" ) ).toBeVisible( );
    mockRenderedUuids.length = 0;

    act( ( ) => {
      useStore.setState( {
        uploadQueue: ["obs-a"],
        totalUploadProgress: [{
          uuid: "obs-a",
          currentIncrements: 1,
          totalIncrements: 4,
          totalProgress: 0.25,
        }],
      } );
    } );

    expect( mockRenderedUuids ).toContain( "obs-a" );
    expect( mockRenderedUuids ).not.toContain( "obs-b" );
    expect( mockPropsByUuid["obs-a"] ).toEqual( expect.objectContaining( {
      queued: true,
      uploadProgress: 0.25,
    } ) );
    expect( mockPropsByUuid["obs-b"] ).toEqual( expect.objectContaining( {
      queued: false,
    } ) );
  } );
} );
