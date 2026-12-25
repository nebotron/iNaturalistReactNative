import { fireEvent, screen } from "@testing-library/react-native";
import OtherDataSection from "components/ObsEdit/OtherDataSection";
import React from "react";
import { Alert } from "react-native";
import * as useCurrentUser from "sharedHooks/useCurrentUser";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

const mockNavigate = jest.fn( );
const mockUpdateObservationKeys = jest.fn( );

jest.mock( "@react-navigation/native", () => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: () => ( { navigate: mockNavigate } ),
  };
} );

jest.mock( "sharedHooks/useFeatureFlag", () => ( {
  __esModule: true,
  default: jest.fn( () => true ),
} ) );

jest.mock( "sharedHooks/useCurrentUser", () => ( {
  __esModule: true,
  default: jest.fn( () => null ),
} ) );

jest.mock( "sharedHooks/useAuthenticatedQuery", () => ( {
  __esModule: true,
  default: () => ( {
    data: [],
    isLoading: false,
    refetch: jest.fn( ),
  } ),
} ) );

function renderOtherDataSection( props = {} ) {
  return renderComponent(
    <OtherDataSection
      currentObservation={factory( "LocalObservation" )}
      updateObservationKeys={mockUpdateObservationKeys}
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...props}
    />,
  );
}

describe( "OtherDataSection", () => {
  beforeEach( () => {
    jest.clearAllMocks( );
    jest.spyOn( useCurrentUser, "default" ).mockReturnValue( null );
  } );

  it( "has no accessibility errors", () => {
    // const otherData = (
    //   <OtherDataSection />
    // );

    // Disabled during the update to RN 0.78
    // expect( otherData ).toBeAccessible();
  } );

  it( "opens notes sheet when notes dropdown is tapped", ( ) => {
    renderOtherDataSection( );

    const notesDropdown = screen.getByLabelText( /Add optional notes/ );
    expect( notesDropdown ).toBeVisible( );
    fireEvent.press( notesDropdown );

    const notesHeader = screen.getByText( /NOTES/ );
    expect( notesHeader ).toBeVisible( );
  } );

  it( "opens captive sheet when captive dropdown is tapped", ( ) => {
    renderOtherDataSection( );

    const captiveDropdown = screen.getByLabelText( /Select captive or cultivated status/ );
    fireEvent.press( captiveDropdown );

    const captiveHeader = screen.getByText( /WILD STATUS/ );
    expect( captiveHeader ).toBeVisible( );
  } );

  it( "opens geoprivacy sheet when geoprivacy dropdown is tapped", ( ) => {
    renderOtherDataSection( );

    const geoprivacyDropdown = screen.getByLabelText( /Select geoprivacy status/ );
    fireEvent.press( geoprivacyDropdown );

    const geoprivacyHeader = screen.getByText( /GEOPRIVACY/ );
    expect( geoprivacyHeader ).toBeVisible( );
  } );

  it( "saves obscured geoprivacy when that option is confirmed", ( ) => {
    renderOtherDataSection( );

    fireEvent.press( screen.getByLabelText( /Select geoprivacy status/ ) );
    fireEvent.press( screen.getByRole( "button", { name: "Obscured" } ) );
    fireEvent.press( screen.getByRole( "button", { name: "CONFIRM" } ) );

    expect( mockUpdateObservationKeys ).toHaveBeenCalledWith( {
      geoprivacy: "obscured",
    } );
  } );

  describe( "annotations row", ( ) => {
    it( "saves the chosen annotations", ( ) => {
      renderOtherDataSection( );

      fireEvent.press( screen.getByLabelText( "Select annotations" ) );
      const choose = name => fireEvent.press( screen.getByRole( "checkbox", { name } ) );
      choose( "Life stage: Adult" );
      choose( "Sex: Cannot be determined" );
      choose( /nest, web, burrow/ );
      fireEvent.press( screen.getByRole( "button", { name: "CONFIRM" } ) );

      const { annotations } = mockUpdateObservationKeys.mock.calls[0][0];
      expect( annotations.map( a => [a.controlled_attribute_id, a.controlled_value_id] ) )
        .toEqual( [[1, 2], [9, 20], [22, 35]] );
    } );

    it( "shows what's already marked", ( ) => {
      renderOtherDataSection( {
        currentObservation: factory( "LocalObservation", {
          annotations: [
            { uuid: "a", controlled_attribute_id: 22, controlled_value_id: 23 },
            { uuid: "b", controlled_attribute_id: 22, controlled_value_id: 25 },
            { uuid: "c", controlled_attribute_id: 17, controlled_value_id: 19 },
          ],
        } ),
      } );

      expect( screen.getByText( "Alive or dead: Dead; Evidence of presence: Feather, Scat" ) )
        .toBeVisible( );
    } );

    it( "is hidden for humans, which can't be annotated", ( ) => {
      renderOtherDataSection( {
        currentObservation: factory( "LocalObservation", {
          taxon: { id: 43584, ancestor_ids: [48460, 1, 2, 355675, 40151, 43583, 43584] },
        } ),
      } );

      expect( screen.queryByLabelText( "Select annotations" ) ).toBeNull( );
    } );
  } );

  describe( "projects row", () => {
    it( "shows Add to Projects when no projects are selected", ( ) => {
      renderOtherDataSection( {
        currentObservation: {
          ...factory( "LocalObservation" ),
          projectObservations: [],
        },
      } );

      expect( screen.getByLabelText( /Add to Projects/ ) ).toBeVisible( );
      expect( screen.getByText( "Add to Projects" ) ).toBeVisible( );
    } );

    it( "excludes pending-removal projects from the count", ( ) => {
      renderOtherDataSection( {
        currentObservation: {
          ...factory( "LocalObservation" ),
          projectObservations: [
            { projectId: 1 },
            { projectId: 2, _pendingRemoval: true },
          ],
        },
      } );

      expect( screen.getByLabelText( /Added to 1 Project/ ) ).toBeVisible( );
      expect( screen.getByText( "Added to 1 Project" ) ).toBeVisible( );
    } );

    it( "shows Added to N Projects when projects are selected", ( ) => {
      renderOtherDataSection( {
        currentObservation: {
          ...factory( "LocalObservation" ),
          projectObservations: [{ projectId: 1 }, { projectId: 2 }],
        },
      } );

      expect( screen.getByLabelText( /Added to 2 Projects/ ) ).toBeVisible( );
      expect( screen.getByText( "Added to 2 Projects" ) ).toBeVisible( );
    } );

    it( "shows logged-out alert when projects row is tapped without a user", ( ) => {
      const alertSpy = jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
      renderOtherDataSection( );

      fireEvent.press( screen.getByLabelText( /Add to Projects/ ) );

      expect( alertSpy ).toHaveBeenCalledWith(
        "Please log in",
        "You need to be logged in to add observations to projects.",
      );
      expect( mockNavigate ).not.toHaveBeenCalled( );
    } );

    it( "navigates to AddToProjects when logged in", ( ) => {
      jest.spyOn( useCurrentUser, "default" ).mockReturnValue( factory( "LocalUser" ) );
      renderOtherDataSection( );

      fireEvent.press( screen.getByLabelText( /Add to Projects/ ) );

      expect( mockNavigate ).toHaveBeenCalledWith( "AddToProjects" );
    } );
  } );
} );
