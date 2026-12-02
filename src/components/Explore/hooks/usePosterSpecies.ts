import { PHOTO_FIELDS } from "api/fields";
import { fetchSpeciesCounts } from "api/observations";
import { fetchTaxaBasics } from "api/taxa";
import type { ApiOpts } from "api/types";
import type { PosterSpecies } from "components/Explore/helpers/posterLayout";
import type { ApiLicensedPhoto } from "components/Explore/helpers/posterPhotos";
import { firstPosterPhoto, toPosterPhoto } from "components/Explore/helpers/posterPhotos";
import i18n from "i18next";
import { useMemo } from "react";
import { log } from "sharedHelpers/logger";
import { useAuthenticatedQuery } from "sharedHooks";
import useCurrentUser from "sharedHooks/useCurrentUser";

const logger = log.extend( "explorePoster" );

// The most species on one poster: the most observed, when there are more. Also
// the most the species counts endpoint returns in one page.
const POSTER_SPECIES_LIMIT = 500;
// The most ids /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

interface ApiPosterTaxon {
  id: number;
  name?: string;
  preferred_common_name?: string | null;
  iconic_taxon_name?: string | null;
  ancestor_ids?: number[] | null;
  default_photo?: ApiLicensedPhoto | null;
  taxon_photos?: { photo?: ApiLicensedPhoto | null }[] | null;
  rank?: string;
}

interface SpeciesCountsResponse {
  total_results?: number;
  results?: { count: number; taxon: ApiPosterTaxon }[];
}

export interface PosterTaxonName {
  name: string;
  commonName?: string | null;
  rank?: string;
}

// Requests one batch at a time, so a big poster doesn't fire dozens at once
const fetchTaxaInBatches = async (
  ids: number[],
  fields: Record<string, unknown>,
  opts: ApiOpts,
  params: Record<string, unknown> = {},
): Promise<ApiPosterTaxon[]> => {
  const taxa: ApiPosterTaxon[] = [];
  for ( let i = 0; i < ids.length; i += TAXA_PER_REQUEST ) {
    // eslint-disable-next-line no-await-in-loop
    const batch = await fetchTaxaBasics( ids.slice( i, i + TAXA_PER_REQUEST ), opts, {
      ...params,
      fields,
    } );
    if ( Array.isArray( batch ) ) taxa.push( ...batch );
  }
  return taxa;
};

export const fetchPosterSpecies = async (
  params: Record<string, unknown>,
  locale: string | undefined,
  opts: ApiOpts,
): Promise<{ species: PosterSpecies[]; total: number }> => {
  const response = await fetchSpeciesCounts<SpeciesCountsResponse>( {
    ...params,
    // The most observed, when there are more than fit
    order_by: "count",
    order: "desc",
    per_page: POSTER_SPECIES_LIMIT,
    ...( locale && { locale } ),
    fields: {
      count: true,
      taxon: {
        id: true,
        name: true,
        preferred_common_name: true,
        iconic_taxon_name: true,
        ancestor_ids: true,
        default_photo: PHOTO_FIELDS,
      },
    },
  }, opts ) as SpeciesCountsResponse | null;
  if ( !response?.results ) {
    throw new Error( "Couldn't load the poster's species" );
  }
  const results = response.results.filter( result => result?.taxon?.id );

  // Species whose default photo can't go on the poster look through the rest
  // of their photos for one that can
  const needPhotos = results
    .filter( ( { taxon } ) => !toPosterPhoto( taxon.default_photo ) )
    .map( ( { taxon } ) => taxon.id );
  const withPhotos = needPhotos.length > 0
    ? await fetchTaxaInBatches(
      needPhotos,
      { id: true, taxon_photos: { photo: PHOTO_FIELDS } },
      opts,
    )
    : [];
  const otherPhotos = new Map( withPhotos.map( taxon => [
    taxon.id,
    firstPosterPhoto( ( taxon.taxon_photos || [] ).map( taxonPhoto => taxonPhoto?.photo ) ),
  ] ) );

  const species = results.map( ( { count, taxon } ) => ( {
    id: taxon.id,
    name: taxon.name || "",
    commonName: taxon.preferred_common_name,
    iconicTaxonName: taxon.iconic_taxon_name,
    ancestorIds: ( taxon.ancestor_ids || [] ).map( Number ).filter( id => id !== taxon.id ),
    count,
    photo: toPosterPhoto( taxon.default_photo ) || otherPhotos.get( taxon.id ) || null,
  } ) );
  // How often the search through other photos finds one, to judge whether
  // it's worth its requests
  const fallbackFound = species.filter( item => otherPhotos.get( item.id ) ).length;
  logger.info( "poster_photos", JSON.stringify( {
    species: species.length,
    default: species.length - needPhotos.length,
    fallback: fallbackFound,
    none: needPhotos.length - fallbackFound,
  } ) );
  return { species, total: response.total_results ?? species.length };
};

// Signed-out users have no account locale, so common names need the app
// language passed explicitly
const useLocale = ( ) => {
  const currentUser = useCurrentUser( );
  return currentUser
    ? undefined
    : i18n?.language ?? "en";
};

export const usePosterSpecies = (
  params: Record<string, unknown>,
  enabled: boolean,
) => {
  const locale = useLocale( );
  return useAuthenticatedQuery(
    ["explorePosterSpecies", params, locale],
    optsWithAuth => fetchPosterSpecies( params, locale, optsWithAuth ),
    { enabled },
  );
};

// Names for the groups the poster labels, which species counts don't include
export const usePosterTaxonNames = ( ids: number[], enabled: boolean ) => {
  const locale = useLocale( );
  const sortedIds = useMemo( ( ) => [...ids].sort( ( a, b ) => a - b ), [ids] );
  const { data } = useAuthenticatedQuery(
    ["explorePosterTaxonNames", sortedIds.join( "," ), locale],
    async optsWithAuth => {
      const taxa = await fetchTaxaInBatches(
        sortedIds,
        {
          id: true, name: true, preferred_common_name: true, rank: true,
        },
        optsWithAuth,
        locale
          ? { locale }
          : {},
      );
      return taxa.map( taxon => [taxon.id, {
        name: taxon.name || "",
        commonName: taxon.preferred_common_name,
        rank: taxon.rank,
      }] as [number, PosterTaxonName] );
    },
    { enabled: enabled && sortedIds.length > 0, staleTime: Infinity },
  );
  return useMemo( ( ) => new Map( data || [] ), [data] );
};
