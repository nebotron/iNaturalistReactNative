import { Realm } from "@realm/react";
import type { ApiProjectSummaryWithPOF } from "api/types";
import { UpdateMode } from "realm";
import ProjectObservationField from "realmModels/ProjectObservationField";
import ProjectObservationRule from "realmModels/ProjectObservationRule";
import Taxon from "realmModels/Taxon";
import type {
  RealmProject,
  RealmProjectObservationField,
  RealmProjectObservationRule,
} from "realmModels/types";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

// The saved properties of a project's fields and rules as strings, the same for
// a mapped API response and for what's in Realm
const comparableFields = (
  fields: Iterable<Pick<RealmProjectObservationField, "id" | "obsField" | "position" | "required">>,
) => JSON.stringify( Array.from( fields, ( {
  id, obsField, position, required,
} ) => [
  id,
  position,
  required,
  obsField
    ? [
      obsField.id,
      obsField.name ?? null,
      obsField.datatype ?? null,
      obsField.description ?? null,
      Array.from( obsField.allowedValues ),
    ]
    : null,
] ) );

const comparableRules = (
  rules: Iterable<Pick<
    RealmProjectObservationRule, "id" | "operand_id" | "operator" | "place_display_name"
  >>,
) => JSON.stringify( Array.from( rules, rule => [
  rule.id,
  rule.operand_id ?? null,
  rule.operator,
  rule.place_display_name ?? null,
] ) );

class Project extends Realm.Object {
  static mapApiToRealm( apiProject: ApiProjectSummaryWithPOF ) {
    if ( !apiProject ) return apiProject;

    const pofs = ( apiProject.project_observation_fields || [] ).map(
      pof => ProjectObservationField.mapApiToRealm( pof ),
    );

    const localProject = {
      ...apiProject,
      projectObservationFields: pofs,
      project_observation_rules: ( apiProject.project_observation_rules || [] ).map(
        rule => ProjectObservationRule.mapApiToRealm( rule ),
      ),
      // Leaving this here explicitly as a reminder to potentially need to refactor project_type
      // into projectType across the entire codebase for consistency with other data models
      project_type: apiProject.project_type,
    };

    return localProject;
  }

  // Whether writing this project would leave it, and the taxa its rules need, as
  // they are. Joined projects are fetched at every launch and rarely change.
  static isSavedUnchanged( apiProject: ApiProjectSummaryWithPOF, realm: Realm ) {
    const saved = realm.objectForPrimaryKey<RealmProject>( "Project", apiProject.id );
    if ( !saved ) return false;
    const mapped = Project.mapApiToRealm( apiProject );
    // Realm keeps the saved value of a field the response lacks
    const sameFields = ( ["icon", "project_type", "title"] as const ).every(
      key => mapped[key] === undefined || mapped[key] === saved[key],
    );
    if ( !sameFields ) return false;
    if (
      comparableFields( mapped.projectObservationFields )
        !== comparableFields( saved.projectObservationFields )
      || comparableRules( mapped.project_observation_rules )
        !== comparableRules( saved.project_observation_rules )
    ) return false;
    return ( apiProject.project_observation_rules || [] ).every( rule => (
      rule.operator !== "in_taxon?"
      || !rule.taxon?.id
      || Taxon.savedDifferences( Taxon.mapApiToRealm( rule.taxon, realm ), realm ).length === 0
    ) );
  }

  static upsertRemoteProjects( apiProjects: ApiProjectSummaryWithPOF[], realm: Realm ) {
    if ( !apiProjects || apiProjects.length === 0 ) return;

    const changedProjects = apiProjects.filter(
      apiProject => !Project.isSavedUnchanged( apiProject, realm ),
    );
    if ( changedProjects.length === 0 ) return;

    safeRealmWrite( realm, ( ) => {
      changedProjects.forEach( apiProject => {
        // For rules that require a taxon, map it to Taxon realm for offline capabilities
        ( apiProject.project_observation_rules || [] ).forEach( rule => {
          if ( rule.operator !== "in_taxon?" ) return;
          const { taxon } = rule;
          if ( !taxon?.id ) return;
          const mappedTaxon = Taxon.mapApiToRealm( taxon, realm );
          realm.create(
            "Taxon",
            Taxon.forUpdate( mappedTaxon ),
            UpdateMode.Modified,
          );
        } );
        const projectMappedForRealm = Project.mapApiToRealm( apiProject );
        realm.create(
          "Project",
          projectMappedForRealm,
          UpdateMode.Modified,
        );
      } );
    }, "upserting projects in Project" );
  }

  static mapRealmToPojo( realmProject: RealmProject, realm: Realm ) {
    const pojoPOFs = realmProject.projectObservationFields
      .map( pof => ProjectObservationField.mapRealmToPojo( pof ) );
    return {
      icon: realmProject.icon,
      id: realmProject.id,
      projectObservationFields: pojoPOFs.length > 0
        ? pojoPOFs
          // Add to projects screen should display them in this order
          .sort( ( a, b ) => a.position - b.position )
        : [],
      project_observation_rules: realmProject.project_observation_rules
        .map( rule => ProjectObservationRule.mapRealmToPojo( rule, realm ) ),
      project_type: realmProject.project_type,
      title: realmProject.title,
    };
  }

  static schema = {
    name: "Project",
    primaryKey: "id",
    properties: {
      icon: "string?",
      id: "int",
      projectObservationFields: "ProjectObservationField[]",
      project_observation_rules: "ProjectObservationRule[]",
      project_type: "string?",
      title: "string?",
    },
  };
}

export default Project;
