// The jsx wrapper in patches/react-native-css-interop+0.2.6.patch: only
// elements that name a className, or carry a style only the interop can read,
// go through NativeWind's interop
// react-native-css-interop comes with nativewind, which is what the app lists
/* eslint-disable import/no-extraneous-dependencies */
import { interopComponents } from "react-native-css-interop/dist/runtime/api";
import { opaqueStyles } from "react-native-css-interop/dist/runtime/native/styles";
import wrapJSX from "react-native-css-interop/dist/runtime/wrap-jsx";

const Base = ( ) => null;
const Interop = ( ) => null;

describe( "wrapJSX", ( ) => {
  const jsx = jest.fn( ( type: unknown ) => type );
  const wrapped = wrapJSX( jsx );

  beforeAll( ( ) => {
    interopComponents.set( Base, Interop );
  } );

  afterAll( ( ) => {
    interopComponents.delete( Base );
  } );

  it( "renders an element without a className as the plain component", ( ) => {
    expect( wrapped( Base, { style: { flex: 1 }, children: "hi" } ) ).toBe( Base );
  } );

  it( "goes through the interop for an element with a className", ( ) => {
    expect( wrapped( Base, { className: "flex-1" } ) ).toBe( Interop );
  } );

  it( "keeps the interop when the className is undefined, so the type is stable", ( ) => {
    expect( wrapped( Base, { className: undefined } ) ).toBe( Interop );
  } );

  it( "goes through the interop for other *ClassName props", ( ) => {
    expect( wrapped( Base, { contentContainerClassName: "p-4" } ) ).toBe( Interop );
  } );

  it( "goes through the interop for a style that remapProps made from a className", ( ) => {
    // What remapProps passes on in place of, say, imageClassName
    const placeholder = {};
    opaqueStyles.set( placeholder, { classNames: ["h-full"] } );
    expect( wrapped( Base, { style: [{ flex: 1 }, [placeholder]] } ) ).toBe( Interop );
    expect( wrapped( Base, { imageStyle: placeholder } ) ).toBe( Interop );
    expect( wrapped( Base, { style: [{ flex: 1 }, null] } ) ).toBe( Base );
  } );

  it( "skips the interop when cssInterop is false, and drops the prop", ( ) => {
    const props: Record<string, unknown> = { className: "flex-1", cssInterop: false };
    expect( wrapped( Base, props ) ).toBe( Base );
    expect( props ).not.toHaveProperty( "cssInterop" );
  } );
} );
