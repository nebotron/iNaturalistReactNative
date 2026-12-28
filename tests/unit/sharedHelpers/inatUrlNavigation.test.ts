import { StackActions } from "@react-navigation/native";
import { openInatUrl, parseInatUrl } from "sharedHelpers/inatUrlNavigation";

const HOST = "https://www.inaturalist.org";

describe( "parseInatUrl", ( ) => {
  it.each( [
    [`${HOST}/blog/12345`, "12345"],
    [`${HOST}/posts/12345`, "12345"],
    [`${HOST}/posts/12345-some-title`, "12345-some-title"],
    [`${HOST}/blog/12345/edit`, "12345"],
    [`${HOST}/posts/12345/edit`, "12345"],
    [`${HOST}/blog/new`, "new"],
    [`${HOST}/blog/archives/2024/3`, "archives"],
  ] )( "recognizes %s as post %s", ( href, id ) => {
    expect( parseInatUrl( href ) ).toEqual( { type: "post", id } );
  } );

  it.each( [
    `${HOST}/blog`,
    `${HOST}/journal/some-user/12345`,
  ] )( "leaves %s for the browser", href => {
    expect( parseInatUrl( href ) ).toBeNull( );
  } );

  it.each( [
    [`${HOST}/people/kueda`, "kueda"],
    [`${HOST}/people/477`, "477"],
    ["https://inaturalist.org/people/kueda/followers", "kueda"],
    [`${HOST}/users/477`, "477"],
  ] )( "recognizes %s as user %s", ( href, id ) => {
    expect( parseInatUrl( href ) ).toEqual( { type: "user", id } );
  } );

  it.each( [
    `${HOST}/people/search`,
    `${HOST}/people/leaderboard/2024`,
    `${HOST}/users/edit`,
    `${HOST}/users/sign_in`,
  ] )( "does not treat %s as a profile", href => {
    expect( parseInatUrl( href ) ).toBeNull( );
  } );

  it( "keeps a project journal link as a project", ( ) => {
    expect( parseInatUrl( `${HOST}/projects/city-nature/journal/12345` ) ).toEqual( {
      type: "project",
      id: "city-nature",
    } );
  } );

  it( "parses a people login URL as a user target", ( ) => {
    expect( parseInatUrl( "https://www.inaturalist.org/people/example" ) ).toEqual( {
      type: "user",
      id: "example",
    } );
  } );

  it( "parses a numeric people URL as a user target with a numeric id segment", ( ) => {
    expect( parseInatUrl( "https://www.inaturalist.org/people/123" ) ).toEqual( {
      type: "user",
      id: "123",
    } );
  } );

  it( "returns null for a non-iNaturalist host", ( ) => {
    expect( parseInatUrl( "https://example.com/people/example" ) ).toBeNull( );
  } );

  it( "returns null for reserved /people/ collection routes", ( ) => {
    expect( parseInatUrl( "https://www.inaturalist.org/people/new" ) ).toBeNull( );
    expect(
      parseInatUrl( "https://www.inaturalist.org/people/leaderboard" ),
    ).toBeNull( );
  } );
} );

describe( "openInatUrl", ( ) => {
  it( "pushes UserProfile with userId for a numeric people URL", async ( ) => {
    const dispatch = jest.fn( );
    const navigation = { dispatch } as never;

    const handled = await openInatUrl(
      { type: "user", id: "123" },
      navigation,
    );

    expect( handled ).toBe( true );
    expect( dispatch ).toHaveBeenCalledWith(
      StackActions.push( "UserProfile", { userId: 123 } ),
    );
  } );

  it( "pushes PostDetails with the numeric id", async ( ) => {
    const dispatch = jest.fn( );
    const navigation = { dispatch };
    const parsed = parseInatUrl( `${HOST}/blog/12345-some-title` );

    if ( !parsed ) {
      throw new Error( "expected a post link" );
    }

    await expect( openInatUrl( parsed, navigation ) ).resolves.toBe( true );
    expect( dispatch ).toHaveBeenCalledWith(
      StackActions.push( "PostDetails", { id: 12345 } ),
    );
  } );

  it( "does not navigate when the post segment is not numeric", async ( ) => {
    const dispatch = jest.fn( );
    const navigation = { dispatch };
    const parsed = parseInatUrl( `${HOST}/blog/new` );

    if ( !parsed ) {
      throw new Error( "expected a post link" );
    }

    await expect( openInatUrl( parsed, navigation ) ).resolves.toBe( false );
    expect( dispatch ).not.toHaveBeenCalled( );
  } );

  it.each( [
    [`${HOST}/people/kueda`, { login: "kueda" }],
    [`${HOST}/people/477`, { userId: 477 }],
    [`${HOST}/users/477`, { userId: 477 }],
  ] )( "pushes UserProfile for %s", async ( href, params ) => {
    const dispatch = jest.fn( );
    const parsed = parseInatUrl( href );

    if ( !parsed ) {
      throw new Error( "expected a user link" );
    }

    await expect( openInatUrl( parsed, { dispatch } ) ).resolves.toBe( true );
    expect( dispatch ).toHaveBeenCalledWith( StackActions.push( "UserProfile", params ) );
  } );

  it( "pushes ObsDetails straight from an observation UUID link", async ( ) => {
    const dispatch = jest.fn( );
    const uuid = "0f2c2b1a-9d3e-4b8a-8c1d-2e3f4a5b6c7d";
    const parsed = parseInatUrl( `${HOST}/observations/${uuid.toUpperCase( )}` );

    if ( !parsed ) {
      throw new Error( "expected an observation link" );
    }

    await expect( openInatUrl( parsed, { dispatch } ) ).resolves.toBe( true );
    expect( dispatch ).toHaveBeenCalledWith( StackActions.push( "ObsDetails", { uuid } ) );
  } );

  it.each( ["new", "kueda"] )( "leaves /observations/%s for the browser", async segment => {
    const dispatch = jest.fn( );
    const parsed = parseInatUrl( `${HOST}/observations/${segment}` );

    if ( !parsed ) {
      throw new Error( "expected an observation link" );
    }

    await expect( openInatUrl( parsed, { dispatch } ) ).resolves.toBe( false );
    expect( dispatch ).not.toHaveBeenCalled( );
  } );
} );
