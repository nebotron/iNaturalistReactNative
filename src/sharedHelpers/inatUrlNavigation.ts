import type { NavigationProp, ParamListBase } from "@react-navigation/native";
import { StackActions } from "@react-navigation/native";
import { searchObservations } from "api/observations";
import { searchProjects } from "api/projects";
import { getJWT } from "components/LoginSignUp/AuthenticationService";
import { openExternalWebBrowser } from "sharedHelpers/util";

const ALLOWED_HOSTS = [
  "www.inaturalist.org",
  "inaturalist.org",
  "api.inaturalist.org",
  "staging.inaturalist.org",
];

// /people/<segment> pages that aren't a person's profile
const RESERVED_PEOPLE_SEGMENTS = new Set( ["new", "leaderboard", "search"] );

export type InatUrlTarget =
  | { type: "observation"; id: string }
  | { type: "taxon"; id: string }
  | { type: "project"; id: string }
  | { type: "user"; id: string }
  | { type: "post"; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseNumericId( segment: string ): number | null {
  // Matches IDs like "1234" and also slugs that start with a number ID "1234-taxon-name"
  const match = segment.match( /^(\d+)/ );
  if ( !match ) {
    return null;
  }
  return Number( match[1] );
}

export function parseInatUrl( href: string ): InatUrlTarget | null {
  const { host, pathname } = new URL( href );
  if ( !ALLOWED_HOSTS.includes( host ) ) {
    return null;
  }

  const segments = pathname.split( "/" ).filter( Boolean );
  if ( segments.length < 2 ) {
    return null;
  }

  const [resource, firstSegment] = segments;

  switch ( resource ) {
    case "observations":
      return { type: "observation", id: firstSegment };
    case "taxa":
      return { type: "taxon", id: firstSegment };
    case "blog":
    case "posts":
      return { type: "post", id: firstSegment };
    case "projects":
      return { type: "project", id: firstSegment };
    case "people":
      // A person's profile, by login or ID: /people/kueda or /people/477
      return RESERVED_PEOPLE_SEGMENTS.has( firstSegment )
        ? null
        : { type: "user", id: firstSegment };
    case "users":
      // Only /users/<id> is a profile; /users/edit, /users/sign_in etc. are not
      return /^\d+$/.test( firstSegment )
        ? { type: "user", id: firstSegment }
        : null;
    default:
      return null;
  }
}

// We use dispatch(StackActions.push(...)) instead of navigation.push() so the
// Rozenite control's nav ref can call this outside of a Screen. They behave the same.
export async function openInatUrl(
  parsed: InatUrlTarget,
  navigation: NavigationProp<ParamListBase>,
): Promise<boolean> {
  const { type, id } = parsed;
  switch ( type ) {
    case "taxon": {
      const taxonID = parseNumericId( id );
      if ( taxonID ) {
        navigation.dispatch( StackActions.push( "TaxonDetails", { id: taxonID } ) );
        return true;
      }
      return false;
    }
    case "post": {
      const postId = parseNumericId( id );
      if ( postId ) {
        navigation.dispatch( StackActions.push( "PostDetails", { id: postId } ) );
        return true;
      }
      return false;
    }
    case "project": {
      const projectId = parseNumericId( id );
      if ( projectId ) {
        navigation.dispatch( StackActions.push( "ProjectDetails", { id: projectId } ) );
        return true;
      }
      // Currently, ProjectDetails can not handle slugs as nav param to display a project.
      // Lookup of a project ID by a given slug is adapted from observations below.
      const searchParams = {
        q: id,
        fields: {
          slug: true,
        },
      };
      const apiToken = await getJWT( );
      const options = {
        api_token: apiToken,
      };
      const { results } = await searchProjects( searchParams, options );
      const project = results?.find( ( result: { slug?: string } ) => result.slug === id );
      if ( project?.id ) {
        navigation.dispatch( StackActions.push( "ProjectDetails", { id: project.id } ) );
        return true;
      }
      return false;
    }
    case "user": {
      const params = /^\d+$/.test( id )
        ? { userId: Number( id ) }
        : { login: decodeURIComponent( id ) };
      navigation.dispatch( StackActions.push( "UserProfile", params ) );
      return true;
    }
    case "observation": {
      if ( UUID.test( id ) ) {
        navigation.dispatch( StackActions.push( "ObsDetails", { uuid: id.toLowerCase( ) } ) );
        return true;
      }
      // Anything but an ID (/observations/new, /observations/<login>) isn't one
      // observation; searching for a null id would open an arbitrary one
      if ( !/^\d+$/.test( id ) ) {
        return false;
      }
      const observationId = Number( id );
      // Currently, ObsDetails can only handle a uuid as nav param. So, we do the same thing we do
      // in useLinking, get a UUID for the ID from the link via the API.
      const searchParams = { id: observationId };
      const apiToken = await getJWT( );
      const options = {
        api_token: apiToken,
      };
      const { results } = await searchObservations( searchParams, options );
      const uuid = results?.[0]?.uuid;

      if ( uuid ) {
        navigation.dispatch( StackActions.push( "ObsDetails", { uuid } ) );
        return true;
      }
      return false;
    }
    default:
      return false;
  }
}

// Opens an iNat link on its screen in the app when there is one, and anything
// else in the browser
export async function openUrlInApp(
  href: string,
  navigation: NavigationProp<ParamListBase>,
): Promise<void> {
  let parsed: InatUrlTarget | null = null;
  try {
    parsed = parseInatUrl( href );
  } catch {
    // Not a URL new URL( ) can read; let the OS try
  }
  if ( parsed && await openInatUrl( parsed, navigation ) ) {
    return;
  }
  await openExternalWebBrowser( href );
}
