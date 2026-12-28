import { fireEvent, screen } from "@testing-library/react-native";
import NotificationsListItem from "components/Notifications/NotificationsListItem";
import React from "react";
import { renderComponent } from "tests/helpers/render";

jest.mock( "components/Notifications/ObsNotification", ( ) => ( {
  __esModule: true,
  default: ( ) => null,
} ) );

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => ( { push: jest.fn( ) } ),
} ) );

jest.mock( "sharedHooks/useAuthenticatedMutation", ( ) => ( {
  __esModule: true,
  default: ( ) => ( { mutate: jest.fn( ) } ),
} ) );

const notification = id => ( {
  id, comment_id: id, resource_uuid: `uuid-${id}`, viewed: false,
} );

describe( "NotificationsListItem", ( ) => {
  it( "shows an unviewed notification as unviewed after its row was tapped for another", ( ) => {
    renderComponent( <NotificationsListItem notification={notification( 1 )} /> );
    const unviewedStyle = screen.getByRole( "button" ).props.style;
    fireEvent.press( screen.getByRole( "button" ) );
    expect( screen.getByRole( "button" ).props.style ).not.toEqual( unviewedStyle );

    // Same tree, so the row keeps its state as it does when the list recycles it
    renderComponent(
      <NotificationsListItem notification={notification( 2 )} />,
      screen.rerender,
    );
    expect( screen.getByRole( "button" ).props.style ).toEqual( unviewedStyle );
  } );
} );
