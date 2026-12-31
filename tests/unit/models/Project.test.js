import Project from "realmModels/Project";
import factory from "tests/factory";

describe( "Project", ( ) => {
  describe( "mapRealmToPojo", ( ) => {
    it( "sorts project observation fields by position", ( ) => {
      const mockProject = factory( "LocalProject" );
      mockProject.projectObservationFields = [
        factory( "LocalProjectObservationField", { position: 2 } ),
        factory( "LocalProjectObservationField", { position: 0 } ),
        factory( "LocalProjectObservationField", { position: 1 } ),
      ];

      const mappedProject = Project.mapRealmToPojo( mockProject );

      expect( mappedProject.projectObservationFields.map( pof => pof.position ) )
        .toEqual( [0, 1, 2] );
    } );
  } );

  describe( "mapApiToRealm", ( ) => {
    it( "maps summary fields and POFs", ( ) => {
      const mockRemoteProject = factory( "RemoteProject" );
      const mappedProject = Project.mapApiToRealm( mockRemoteProject );

      expect( mappedProject.description ).toBe( mockRemoteProject.description );
      expect( mappedProject.icon ).toBe( mockRemoteProject.icon );
      expect( mappedProject.id ).toBe( mockRemoteProject.id );
      expect( mappedProject.title ).toBe( mockRemoteProject.title );
      expect( mappedProject.projectObservationFields ).toHaveLength( 1 );
      expect( mappedProject.project_type ).toBe( mockRemoteProject.project_type );
    } );

    it( "maps rules", ( ) => {
      const mockRemoteProject = factory( "RemoteProject", {
        project_observation_rules: [factory( "RemoteProjectObservationRule" )],
        rule_preferences: [{ field: "quality_grade", value: "research,needs_id" }],
      } );
      const mappedProject = Project.mapApiToRealm( mockRemoteProject );

      expect( mappedProject.project_observation_rules ).toHaveLength( 1 );
    } );
  } );

  describe( "upsertRemoteProjects", ( ) => {
    it( "upserts projects and embedded POF and OF", ( ) => {
      const mockRemoteProject = factory( "RemoteProject" );
      Project.upsertRemoteProjects( [mockRemoteProject], global.realm );

      const upsertedProject = global.realm.objectForPrimaryKey( "Project", mockRemoteProject.id );
      expect( upsertedProject.title ).toBe( mockRemoteProject.title );
      const { projectObservationFields } = upsertedProject;
      const pof1 = projectObservationFields[0];
      expect( pof1.id ).toBe(
        mockRemoteProject.project_observation_fields[0].id,
      );
      expect( pof1.obsField.id ).toBe(
        mockRemoteProject.project_observation_fields[0].observation_field.id,
      );
    } );

    it( "persists rules that survive mapRealmToPojo", ( ) => {
      const mockRule = factory( "RemoteProjectObservationRule" );
      const mockRemoteProject = factory( "RemoteProject", {
        project_observation_rules: [mockRule],
        rule_preferences: [
          { field: "d1", value: "2026-09-10" },
          { field: "members_only", value: true },
          { field: "photos", value: false },
          { field: "numeric", value: 3 },
          { field: "sounds", value: null },
        ],
      } );
      Project.upsertRemoteProjects( [mockRemoteProject], global.realm );

      const upsertedProject = global.realm.objectForPrimaryKey( "Project", mockRemoteProject.id );
      const pojo = Project.mapRealmToPojo( upsertedProject, global.realm );
      const savedTaxon = global.realm.objectForPrimaryKey( "Taxon", mockRule.taxon.id );
      expect( Array.from( savedTaxon.ancestor_ids ) ).toEqual( mockRule.taxon.ancestor_ids );
      expect( pojo.project_observation_rules[0].taxon.id ).toBe( mockRule.operand_id );
    } );

    it( "aborts project upsert when rule taxon fails forUpdate", ( ) => {
      const rejectRule = factory( "RemoteProjectObservationRule", {
        operand_id: 999001,
      } );
      rejectRule.taxon = {
        ancestor_ids: [],
        id: 999001,
        is_active: true,
        name: "Mystery taxon",
        rank: "species",
        rank_level: 10,
      };
      const mockRemoteProject = factory( "RemoteProject", {
        project_observation_rules: [rejectRule],
      } );

      expect( () => {
        Project.upsertRemoteProjects( [mockRemoteProject], global.realm );
      } ).toThrow( "Tried to save taxon w/o ancestor_ids" );

      expect( global.realm.objectForPrimaryKey( "Taxon", 999001 ) ).toBeNull( );
      expect( global.realm.objectForPrimaryKey( "Project", mockRemoteProject.id ) ).toBeNull( );
    } );

    it( "replaces cached rules on re-sync", ( ) => {
      const mockRemoteProject = factory( "RemoteProject", {
        project_observation_rules: [
          factory( "RemoteProjectObservationRule" ),
          factory( "RemoteProjectObservationRule" ),
        ],
      } );
      Project.upsertRemoteProjects( [mockRemoteProject], global.realm );
      const newRule = factory( "RemoteProjectObservationRule" );
      Project.upsertRemoteProjects( [{
        ...mockRemoteProject,
        project_observation_rules: [newRule],
      }], global.realm );

      const upsertedProject = global.realm.objectForPrimaryKey( "Project", mockRemoteProject.id );
      expect( upsertedProject.project_observation_rules.map( r => r.id ) ).toEqual( [newRule.id] );
    } );

    describe( "when saved before", ( ) => {
      const makeSaved = ( ) => {
        const project = factory( "RemoteProject", {
          project_observation_rules: [
            factory( "RemoteProjectObservationRule" ),
            {
              id: 7,
              operand_id: 8,
              operator: "observed_in_place?",
              place: { id: 8, display_name: "Oakland" },
            },
          ],
        } );
        Project.upsertRemoteProjects( [project], global.realm );
        return project;
      };
      let beginTransaction;
      beforeEach( ( ) => {
        beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
      } );
      afterEach( ( ) => beginTransaction.mockRestore( ) );

      it( "writes nothing if it's the same", ( ) => {
        const project = makeSaved( );
        beginTransaction.mockClear( );
        Project.upsertRemoteProjects( [JSON.parse( JSON.stringify( project ) )], global.realm );
        expect( beginTransaction ).not.toHaveBeenCalled( );
      } );

      it.each( [
        ["title", project => { project.title += " changed"; }],
        ["icon", project => { project.icon = "https://example.com/new.png"; }],
        ["field order", project => { project.project_observation_fields[0].position += 1; }],
        ["required field", project => {
          const [pof] = project.project_observation_fields;
          pof.required = !pof.required;
        }],
        ["field's values", project => {
          project.project_observation_fields[0].observation_field.allowed_values = "x|y|z";
        }],
        ["rule's place", project => {
          project.project_observation_rules[1].place.display_name = "Berkeley";
        }],
        ["rule's taxon", project => {
          project.project_observation_rules[0].taxon.name = "Newname newname";
        }],
        ["removed rules", project => { project.project_observation_rules = []; }],
      ] )( "writes a changed %s", ( _name, change ) => {
        const project = JSON.parse( JSON.stringify( makeSaved( ) ) );
        change( project );
        beginTransaction.mockClear( );
        Project.upsertRemoteProjects( [project], global.realm );
        expect( beginTransaction ).toHaveBeenCalledTimes( 1 );
        // and has saved it, so there's nothing to write next time
        expect( Project.isSavedUnchanged( project, global.realm ) ).toBe( true );
      } );
    } );
  } );
} );
