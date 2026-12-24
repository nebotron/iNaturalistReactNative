import { renderHook } from "@testing-library/react-native";
import { useGestures } from "sharedHooks/imageZoom/useGestures";

const baseProps = {
  width: 300,
  height: 300,
  center: { x: 150, y: 150 },
};

describe( "useGestures", ( ) => {
  // A rebuilt gesture makes gesture-handler send every callback to the UI
  // thread again, so screens that re-render with new callbacks (the crop
  // editor, every photo grid cell) must keep getting the same one
  it( "keeps the same gestures when only the callbacks change", ( ) => {
    const { result, rerender } = renderHook( props => useGestures( props ), {
      initialProps: {
        ...baseProps,
        onPanStart: jest.fn( ),
        onResetAnimationEnd: jest.fn( ),
        cropPanContext: {
          imageWidth: 400, imageHeight: 300, viewportWidth: 300, viewportHeight: 300, cropSize: 300,
        },
      },
    } );
    const { gestures, reset, zoom } = result.current;

    rerender( {
      ...baseProps,
      center: { x: 150, y: 150 },
      onPanStart: jest.fn( ),
      onResetAnimationEnd: jest.fn( ),
      cropPanContext: {
        imageWidth: 400, imageHeight: 300, viewportWidth: 300, viewportHeight: 300, cropSize: 300,
      },
    } );

    expect( result.current.gestures ).toBe( gestures );
    expect( result.current.reset ).toBe( reset );
    expect( result.current.zoom ).toBe( zoom );
  } );

  it( "builds new gestures when the layout changes", ( ) => {
    const { result, rerender } = renderHook( props => useGestures( props ), {
      initialProps: baseProps,
    } );
    const { gestures } = result.current;

    rerender( { ...baseProps, width: 320, center: { x: 160, y: 150 } } );

    expect( result.current.gestures ).not.toBe( gestures );
  } );

  it( "builds new gestures when the crop changes", ( ) => {
    const crop = {
      imageWidth: 400, imageHeight: 300, viewportWidth: 300, viewportHeight: 300, cropSize: 300,
    };
    const { result, rerender } = renderHook( props => useGestures( props ), {
      initialProps: { ...baseProps, cropPanContext: crop },
    } );
    const { gestures } = result.current;

    rerender( { ...baseProps, cropPanContext: { ...crop, imageWidth: 500 } } );

    expect( result.current.gestures ).not.toBe( gestures );
  } );
} );
