import inatjs from "inaturalistjs";

import type { ErrorWithResponse } from "./error";
import handleError from "./error";
import type { ApiExemplarIdentification, ApiOpts } from "./types";

const EXEMPLAR_IDENTIFICATION_FIELDS = {
  id: true,
  identification: {
    body: true,
    user: {
      icon_url: true,
      id: true,
      login: true,
    },
  },
};

const EXEMPLAR_IDENTIFICATION_COUNT = 10;

const fetchExemplarIdentifications = async (
  taxonId: number,
  opts: ApiOpts = {},
): Promise<ApiExemplarIdentification[]> => {
  try {
    const response = await inatjs.exemplar_identifications.search( {
      fields: EXEMPLAR_IDENTIFICATION_FIELDS,
      order_by: "relevance",
      order: "desc",
      // Before release, determine if we want to include "upvoted: true" (MOB-2024)
      per_page: EXEMPLAR_IDENTIFICATION_COUNT,
      taxon_id: taxonId,
    }, opts );
    return response?.results ?? [];
  } catch ( e ) {
    await handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchExemplarIdentifications", taxonId } },
    );
    return [];
  }
};

interface SearchExemplarIdentificationsParams {
  direct_taxon_id?: number;
  order_by?: "id" | "created_at" | "votes" | "word_count";
  order?: "asc" | "desc";
  per_page?: number;
  page?: number;
  fields?: object;
}

export const searchExemplarIdentifications = async (
  params: SearchExemplarIdentificationsParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.exemplar_identifications.search( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "searchExemplarIdentifications", opts } },
    );
  }
};

export default fetchExemplarIdentifications;
