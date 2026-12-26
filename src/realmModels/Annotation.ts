import { Realm } from "@realm/react";
import type { ApiAnnotation } from "api/types";
import type { RealmAnnotationPojo } from "realmModels/types";
import * as uuid from "uuid";

// A controlled term (e.g. Evidence of Presence) and the value (e.g. Feather)
// an observation is annotated with
class Annotation extends Realm.Object {
  static ANNOTATION_FIELDS = {
    uuid: true,
    controlled_attribute_id: true,
    controlled_value_id: true,
    user_id: true,
  };

  _synced_at?: Date;

  // An annotation is only ever added or removed, never changed, so having been
  // uploaded once is enough
  needsSync( ) {
    return !this._synced_at;
  }

  wasSynced( ) {
    return !!this._synced_at;
  }

  static new( attributeId: number, valueId: number ): RealmAnnotationPojo {
    return {
      uuid: uuid.v4( ).toLowerCase( ),
      controlled_attribute_id: attributeId,
      controlled_value_id: valueId,
    };
  }

  static isActive( annotation: RealmAnnotationPojo ) {
    return !annotation._pendingRemoval && !annotation._pending_deletion;
  }

  static mapApiToRealm( apiAnnotation: ApiAnnotation ): RealmAnnotationPojo {
    return {
      uuid: apiAnnotation.uuid,
      controlled_attribute_id: apiAnnotation.controlled_attribute_id,
      controlled_value_id: apiAnnotation.controlled_value_id,
      // Who added it. Not saved, as only other people's observations need it
      user_id: apiAnnotation.user_id,
      _synced_at: new Date( ),
    };
  }

  static schema = {
    name: "Annotation",
    embedded: true,
    properties: {
      // datetime the annotation was last synced with the server
      _synced_at: "date?",
      _pending_deletion: "bool?",
      // The server assigns its own, which replaces this one on upload
      uuid: "string",
      controlled_attribute_id: "int",
      controlled_value_id: "int",
    },
  };
}

export default Annotation;
