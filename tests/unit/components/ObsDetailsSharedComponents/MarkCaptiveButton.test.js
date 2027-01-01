import { screen, userEvent, waitFor } from "@testing-library/react-native";
import { createComment } from "api/comments";
import { setQualityMetric } from "api/qualityMetrics";
import MarkCaptiveButton from "components/ObsDetailsSharedComponents/MarkCaptiveButton";
import React from "react";
import { Alert } from "react-native";
import useCurrentUser from "sharedHooks/useCurrentUser";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );
jest.mock( "api/comments", ( ) => ( { createComment: jest.fn( ) } ) );
jest.mock( "api/qualityMetrics", ( ) => ( { setQualityMetric: jest.fn( ) } ) );

const COMMENT = "Please tag captive organisms like pets, farm animals, and garden plants as "
  + "captive/cultivated, not wild.";
const observation = { uuid: "a-dog", captive: false, user: { id: 2 } };
const button = ( ) => screen.getByTestId( "MarkCaptiveButton" );

describe( "MarkCaptiveButton", ( ) => {
  beforeEach( ( ) => {
    jest.clearAllMocks( );
    jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
    useCurrentUser.mockReturnValue( { id: 1, login: "me" } );
    setQualityMetric.mockResolvedValue( [] );
    createComment.mockResolvedValue( [] );
  } );

  it( "votes not wild and posts the comment in one tap", async ( ) => {
    const onMarked = jest.fn( );
    renderComponent( <MarkCaptiveButton observation={observation} onMarked={onMarked} /> );
    expect( screen.getByText( "CAPTIVE" ) ).toBeVisible( );
    await userEvent.setup( ).press( button( ) );

    await waitFor( ( ) => expect( onMarked ).toHaveBeenCalledTimes( 1 ) );
    expect( setQualityMetric ).toHaveBeenCalledWith(
      { id: "a-dog", metric: "wild", agree: false },
      expect.anything( ),
    );
    expect( createComment ).toHaveBeenCalledTimes( 1 );
    expect( createComment ).toHaveBeenCalledWith(
      { comment: { body: COMMENT, parent_id: "a-dog", parent_type: "Observation" } },
      expect.anything( ),
    );
    expect( button( ) ).toBeDisabled( );
  } );

  it( "says so, doesn't comment, and can be tried again when the vote fails", async ( ) => {
    setQualityMetric.mockRejectedValue( new Error( "Network request failed" ) );
    renderComponent( <MarkCaptiveButton observation={observation} /> );
    await userEvent.setup( ).press( button( ) );

    await waitFor( ( ) => expect( Alert.alert ).toHaveBeenCalledTimes( 1 ) );
    expect( createComment ).not.toHaveBeenCalled( );
    // The alert shows just before the mutation settles
    await waitFor( ( ) => expect( button( ) ).toBeEnabled( ) );
  } );

  it.each( [
    ["already captive", { captive: true }],
    ["already commented on", { comments: [{ body: COMMENT, user: { id: 1 } }] }],
  ] )( "is disabled when %s", ( _, overrides ) => {
    renderComponent( <MarkCaptiveButton observation={{ ...observation, ...overrides }} /> );
    expect( button( ) ).toBeDisabled( );
  } );

  it( "is hidden on the user's own observations", ( ) => {
    renderComponent( <MarkCaptiveButton observation={{ ...observation, user: { id: 1 } }} /> );
    expect( screen.queryByTestId( "MarkCaptiveButton" ) ).toBeNull( );
  } );

  it( "is hidden when signed out", ( ) => {
    useCurrentUser.mockReturnValue( null );
    renderComponent( <MarkCaptiveButton observation={observation} /> );
    expect( screen.queryByTestId( "MarkCaptiveButton" ) ).toBeNull( );
  } );
} );
