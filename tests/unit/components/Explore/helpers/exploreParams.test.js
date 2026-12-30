import {
  addPageParamsForExplore,
  getNextPageParamForExplore,
} from "components/Explore/helpers/exploreParams";
import factory, { makeResponse } from "tests/factory";

describe( "getNextPageParamForExplore", ( ) => {
  const page = makeResponse( [factory( "RemoteObservation" )] );
  describe( "when order_by is observed_on", ( ) => {
    const params = { order_by: "observed_on", per_page: 2 };
    const pageOf = ( ...days ) => makeResponse( days.map( day => factory( "RemoteObservation", {
      observed_on: day,
      time_observed_at: null,
    } ) ) );

    it( "should start from the last obs's day, even if it has no time", ( ) => {
      expect( getNextPageParamForExplore( pageOf( "2026-07-22", "2026-07-21" ), params ) )
        .toEqual( { date: "2026-07-21", page: 1 } );
    } );
    it( "should go to the next page of a day that fills more than a page", ( ) => {
      const dayPage = pageOf( "2026-07-21", "2026-07-21" );
      expect( getNextPageParamForExplore( dayPage, params ) )
        .toEqual( { date: "2026-07-21", page: 2 } );
      expect( getNextPageParamForExplore( dayPage, params, { date: "2026-07-21", page: 2 } ) )
        .toEqual( { date: "2026-07-21", page: 3 } );
    } );
    it( "should start over at the first page of a new day", ( ) => {
      expect( getNextPageParamForExplore(
        pageOf( "2026-07-21", "2026-07-20" ),
        params,
        { date: "2026-07-21", page: 3 },
      ) ).toEqual( { date: "2026-07-20", page: 1 } );
    } );
    it( "should page a time range by number, keeping its times", ( ) => {
      const timeRange = {
        ...params,
        d1: "2026-07-20T08:00:00.000Z",
        d2: "2026-07-21T09:30:59.999Z",
      };
      const fullPage = pageOf( "2026-07-21", "2026-07-20" );
      // A smaller first page is loaded again in full
      expect( getNextPageParamForExplore( pageOf( "2026-07-21" ), timeRange ) ).toEqual( 1 );
      expect( getNextPageParamForExplore( fullPage, timeRange ) ).toEqual( 2 );
      expect( getNextPageParamForExplore( fullPage, timeRange, 2 ) ).toEqual( 3 );
      expect( addPageParamsForExplore( { ...timeRange, pageParam: 2 } ) )
        .toMatchObject( { d1: timeRange.d1, d2: timeRange.d2, page: 2 } );
    } );
    it( "should end at an obs without a date", ( ) => {
      expect( getNextPageParamForExplore( pageOf( "2026-07-21", null ), params ) ).toBeNull( );
    } );
  } );
  it( "should return an obs id if order_by is created_at", ( ) => {
    const params = { order_by: "created_at" };
    expect( getNextPageParamForExplore( page, params ) ).toEqual( page.results[0].id );
  } );
  it( "should return an obs id if order_by is created_at and order is asc", ( ) => {
    const params = { order_by: "created_at", order: "asc" };
    expect( getNextPageParamForExplore( page, params ) ).toEqual( page.results[0].id );
  } );
  it( "should return an obs id if order_by is blank", ( ) => {
    const params = { };
    expect( getNextPageParamForExplore( page, params ) ).toEqual( page.results[0].id );
  } );
  it( "should return the next page number if order_by is votes", ( ) => {
    const params = { order_by: "votes" };
    expect( getNextPageParamForExplore( page, params ) ).toEqual( page.page + 1 );
  } );
} );

describe( "addPageParamsForExplore", ( ) => {
  it( "should include return_bounds when pageParam is undefined", ( ) => {
    const params = {};
    expect( addPageParamsForExplore( params ).return_bounds ).toEqual( true );
  } );
  it( "should include return_bounds when pageParam is 0", ( ) => {
    const params = { pageParam: 0 };
    expect( addPageParamsForExplore( params ).return_bounds ).toEqual( true );
  } );
  it( "should not include return_bounds when pageParam is 1 ", ( ) => {
    const params = { pageParam: 1 };
    expect( addPageParamsForExplore( params ).return_bounds ).toBeUndefined( );
  } );
  it( "should set d2 and page if order_by is observed_on and order is default desc", ( ) => {
    const pageParam = { date: "2026-07-21", page: 2 };
    const result = addPageParamsForExplore( { pageParam, order_by: "observed_on" } );
    expect( result ).toMatchObject( { d2: "2026-07-21", page: 2 } );
    // Would leave out obs observed earlier but uploaded later
    expect( result.id_below ).toBeUndefined( );
  } );
  it( "should set d1 and page if order_by is observed_on and order is asc", ( ) => {
    const pageParam = { date: "2026-07-21", page: 2 };
    const result = addPageParamsForExplore( { pageParam, order_by: "observed_on", order: "asc" } );
    expect( result ).toMatchObject( { d1: "2026-07-21", page: 2 } );
    expect( result.id_above ).toBeUndefined( );
  } );
  it( "should set id_below if order_by is created_at and order is default desc", ( ) => {
    const params = { pageParam: 123, order_by: "created_at" };
    expect( addPageParamsForExplore( params ).id_below ).toEqual( params.pageParam );
  } );
  it( "should set id_above if order_by is created_at and order is asc", ( ) => {
    const params = { pageParam: 123, order_by: "created_at", order: "asc" };
    expect( addPageParamsForExplore( params ).id_above ).toEqual( params.pageParam );
  } );
  it( "should not change a date uploaded range if order_by is created_at", ( ) => {
    const params = {
      pageParam: 123,
      order_by: "created_at",
      created_d1: "2015-07-22",
      created_d2: "2026-07-22",
    };
    const newParams = addPageParamsForExplore( params );
    expect( newParams.created_d1 ).toEqual( "2015-07-22" );
    expect( newParams.created_d2 ).toEqual( "2026-07-22" );
  } );
  it( "should not change a date uploaded range if order_by is created_at and order is asc", ( ) => {
    const params = {
      pageParam: 123,
      order_by: "created_at",
      order: "asc",
      created_d1: "2015-07-22",
      created_d2: "2026-07-22",
    };
    const newParams = addPageParamsForExplore( params );
    expect( newParams.created_d1 ).toEqual( "2015-07-22" );
    expect( newParams.created_d2 ).toEqual( "2026-07-22" );
  } );
  it( "should set page if order_by is votes", ( ) => {
    const params = { order_by: "votes", pageParam: 1 };
    expect( addPageParamsForExplore( params ).page ).toEqual( params.pageParam );
  } );
  it( "should set id_below if order_by is not specified", ( ) => {
    const params = { pageParam: 123 };
    expect( addPageParamsForExplore( params ).id_below ).toEqual( params.pageParam );
  } );
} );
