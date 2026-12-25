import type { ErrorWithResponse, INatApiError } from "api/error";
import handleError from "api/error";
import type { ApiAnnotation, ApiOpts, ApiResponse } from "api/types";
import inatjs from "inaturalistjs";

export interface AnnotationAttributes {
  controlled_attribute_id: number;
  controlled_value_id: number;
  resource_id: string; // observation uuid
  resource_type: "Observation";
}

// Unlike most endpoints, this one takes no fields and doesn't nest its params
const createAnnotation = async (
  params: AnnotationAttributes,
  opts: ApiOpts = {},
): Promise<ApiResponse<ApiAnnotation> | null | ErrorWithResponse | INatApiError> => {
  try {
    const response = await inatjs.annotations.create( params, opts );
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "createAnnotation", opts } },
    );
  }
};

const deleteAnnotation = async (
  id: string, // uuid
  opts: ApiOpts = {},
): Promise<unknown> => {
  try {
    const response = await inatjs.annotations.delete( { id }, opts );
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "deleteAnnotation", id, opts } },
    );
  }
};

export {
  createAnnotation,
  deleteAnnotation,
};
