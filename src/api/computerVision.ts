import { LIMITED_TAXON_FIELDS } from "api/fields";
import inatjs from "inaturalistjs";
import type { ScoreImageFile } from "sharedHooks/useSuggestions/types";

import { log } from "../../react-native-logs.config";
import type { ErrorWithResponse, INatApiError } from "./error";
import handleError from "./error";
import type {
  ApiDefaultResult, ApiOpts, ApiParams, ApiResponse,
} from "./types";

const logger = log.extend( "computerVision" );

const PARAMS = {
  include_representative_photos: true,
  test_feature: "ancestor_unrestricted",
  fields: {
    combined_score: true,
    vision_score: true,
    taxon: LIMITED_TAXON_FIELDS,
  },
} as const;

interface ScoreImageApiParams extends ApiParams {
  image?: ScoreImageFile;
  lat?: number;
  lng?: number;
  locale?: string;
}

// `source` and `attempt` only label the log line, which is written for failed
// and retried requests; a first-try success isn't logged.
const scoreImage = async <T = ApiDefaultResult>(
  params: ScoreImageApiParams = {},
  opts: ApiOpts = {},
  { source = "unknown", attempt = 1 }: { source?: string; attempt?: number } = {},
): Promise<ApiResponse<T> | null | ErrorWithResponse | INatApiError> => {
  const start = Date.now( );
  try {
    // Must await so a rejected request is caught here and routed through
    // handleError; a bare `return` would leak the raw inatjs error.
    const response = await inatjs.computervision.score_image( { ...PARAMS, ...params }, opts );
    if ( attempt > 1 ) {
      logger.info(
        `score_image ok ms=${Date.now( ) - start} attempt=${attempt} source=${source}`,
      );
    }
    if ( !response ) { return null; }
    return response;
  } catch ( e ) {
    const error = e as ErrorWithResponse;
    const status = error.status ?? error.response?.status ?? error.name;
    logger.warn(
      `score_image failed status=${status} ms=${Date.now( ) - start} attempt=${attempt} `
      + `source=${source}`,
    );
    return handleError( error, { context: { functionName: "scoreImage", opts } } );
  }
};

const scoreObservation = async (
  // `id` is the v2 route param, which expects the observation UUID (the v2
  // endpoint converts it to a serial id server-side).
  params: { id: number | string },
  opts = {},
): Promise<object> => {
  try {
    // Must await so a rejected request is caught here and routed through
    // handleError; a bare `return` would leak the raw inatjs error.
    return await inatjs.computervision.score_observation( {
      ...PARAMS,
      ...params,
      fields: {
        ...PARAMS.fields,
        taxon: { ...PARAMS.fields.taxon, is_active: true },
      },
    }, opts );
  } catch ( e ) {
    return handleError( e as Error, { context: { functionName: "scoreObservation", opts } } );
  }
};

export default scoreImage;
export { scoreObservation };
