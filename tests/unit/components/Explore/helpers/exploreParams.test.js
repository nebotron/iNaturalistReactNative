import {
  addPageParamsForExplore,
  getNextPageParamForExplore,
} from "components/Explore/helpers/exploreParams";
import factory, { makeResponse } from "tests/factory";

describe( "getNextPageParamForExplore", ( ) => {
  const page = makeResponse( [factory( "RemoteObservation" )] );
  it( "should return the next page number if order_by is observed_on", ( ) => {
    const params = { order_by: "observed_on" };
    expect( getNextPageParamForExplore( page, params ) ).toEqual( page.page + 1 );
  } );
  it( "should keep going past an observation without a time", ( ) => {
    const untimed = makeResponse( [factory( "RemoteObservation", { time_observed_at: null } )] );
    const params = { order_by: "observed_on", order: "asc" };
    expect( getNextPageParamForExplore( untimed, params ) ).toEqual( untimed.page + 1 );
  } );
  it( "should stop at the last page the API allows", ( ) => {
    const params = { order_by: "observed_on" };
    const at = pageNumber => getNextPageParamForExplore(
      { ...page, page: pageNumber, per_page: 20 },
      params,
    );
    expect( at( 499 ) ).toEqual( 500 );
    expect( at( 500 ) ).toBeNull( );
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
  it( "should set only the page if order_by is observed_on", ( ) => {
    const params = {
      pageParam: 2, order_by: "observed_on", d1: "2024-06-01", d2: "2024-06-02",
    };
    expect( addPageParamsForExplore( params ) ).toEqual( { ...params, page: 2 } );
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
