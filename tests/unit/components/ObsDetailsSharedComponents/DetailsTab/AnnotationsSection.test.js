import { useNetInfo } from "@react-native-community/netinfo";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { createAnnotation, deleteAnnotation } from "api/annotations";
import { INatApiError } from "api/error";
import AnnotationsSection
  from "components/ObsDetailsSharedComponents/DetailsTab/AnnotationsSection";
import React from "react";
import { Alert } from "react-native";
import * as useCurrentUser from "sharedHooks/useCurrentUser";
import factory, { makeResponse } from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "api/annotations" );
jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const mockUser = factory( "LocalUser" );
const otherUserId = mockUser.id + 1;
const refetch = jest.fn( );
const annotation = ( uuid, termId, valueId, userId ) => ( {
  uuid,
  controlled_attribute_id: termId,
  controlled_value_id: valueId,
  user_id: userId,
} );

const renderSection = ( annotations, props = {} ) => renderComponent(
  <AnnotationsSection
    belongsToCurrentUser={false}
    heading={null}
    observation={{ uuid: "obs-uuid", annotations }}
    refetchRemoteObservation={refetch}
    // eslint-disable-next-line react/jsx-props-no-spreading
    {...props}
  />,
);
const checkbox = name => screen.getByRole( "checkbox", { name } );
const confirm = ( ) => fireEvent.press( screen.getByRole( "button", { name: "CONFIRM" } ) );

beforeEach( ( ) => {
  jest.clearAllMocks( );
  jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
  jest.spyOn( useCurrentUser, "default" ).mockReturnValue( mockUser );
  useNetInfo.mockReturnValue( { isConnected: true } );
} );

it( "adds an annotation and shows it", async ( ) => {
  createAnnotation.mockResolvedValue( makeResponse( [{ uuid: "new-uuid" }] ) );
  renderSection( [] );
  fireEvent.press( screen.getByText( "ADD ANNOTATIONS" ) );
  fireEvent.press( checkbox( "Life stage: Adult" ) );
  confirm( );

  expect( await screen.findByText( "Adult" ) ).toBeVisible( );
  expect( createAnnotation ).toHaveBeenCalledTimes( 1 );
  expect( createAnnotation ).toHaveBeenCalledWith( {
    resource_type: "Observation",
    resource_id: "obs-uuid",
    controlled_attribute_id: 1,
    controlled_value_id: 2,
  }, expect.anything( ) );
  await waitFor( ( ) => expect( refetch ).toHaveBeenCalled( ) );
} );

it( "removes the user's annotation but not anyone else's", async ( ) => {
  deleteAnnotation.mockResolvedValue( null );
  renderSection( [
    annotation( "mine", 9, 10, mockUser.id ),
    annotation( "theirs", 17, 18, otherUserId ),
  ] );
  fireEvent.press( screen.getByText( "EDIT ANNOTATIONS" ) );
  expect( checkbox( "Alive or dead: Alive" ) ).toBeDisabled( );
  expect( checkbox( "Alive or dead: Dead" ) ).toBeDisabled( );
  fireEvent.press( checkbox( "Sex: Female" ) );
  confirm( );

  await waitFor( ( ) => expect( refetch ).toHaveBeenCalled( ) );
  expect( deleteAnnotation ).toHaveBeenCalledTimes( 1 );
  expect( deleteAnnotation ).toHaveBeenCalledWith( "mine", expect.anything( ) );
  expect( createAnnotation ).not.toHaveBeenCalled( );
  expect( screen.queryByText( "Female" ) ).toBeNull( );
  expect( screen.getByText( "Alive" ) ).toBeVisible( );
} );

it( "says why the server turned one down, and doesn't show it", async ( ) => {
  createAnnotation.mockRejectedValue(
    new INatApiError( { errors: [{ message: "You are blocked" }] }, 422 ),
  );
  renderSection( [] );
  fireEvent.press( screen.getByText( "ADD ANNOTATIONS" ) );
  fireEvent.press( checkbox( "Life stage: Adult" ) );
  confirm( );

  await waitFor( ( ) => expect( Alert.alert ).toHaveBeenCalledWith(
    "Error",
    "You are blocked",
    expect.anything( ),
    expect.anything( ),
  ) );
  expect( screen.queryByText( "Adult" ) ).toBeNull( );
} );

it( "only shows annotations when signed out or on the user's own observation", ( ) => {
  const annotations = [annotation( "theirs", 17, 19, otherUserId )];
  renderSection( annotations, { belongsToCurrentUser: true } );
  expect( screen.getByText( "Dead" ) ).toBeVisible( );
  expect( screen.queryByText( "EDIT ANNOTATIONS" ) ).toBeNull( );
  screen.unmount( );

  useCurrentUser.default.mockReturnValue( null );
  renderSection( annotations );
  expect( screen.getByText( "Dead" ) ).toBeVisible( );
  expect( screen.queryByText( "EDIT ANNOTATIONS" ) ).toBeNull( );
} );

it( "is hidden until annotations have loaded", ( ) => {
  renderSection( undefined );
  expect( screen.queryByTestId( "AnnotationsSection" ) ).toBeNull( );
} );

it( "doesn't open the list offline", ( ) => {
  useNetInfo.mockReturnValue( { isConnected: false } );
  renderSection( [] );
  fireEvent.press( screen.getByText( "ADD ANNOTATIONS" ) );
  expect( Alert.alert ).toHaveBeenCalledWith( "You are offline", expect.anything( ) );
  expect( screen.queryByRole( "checkbox", { name: "Life stage: Adult" } ) ).toBeNull( );
} );
