// React tells React DevTools of each update it commits through a global that
// its renderer looks for once, as it loads. This is that global, for
// renderStats.ts. It imports nothing, so nothing here can load the renderer
// first. Debug builds already have DevTools' own and keep it.
type CommitListener = ( root: unknown ) => void;

let listener: CommitListener | null = null;
// eslint-disable-next-line import/prefer-default-export
export const setCommitListener = ( onCommit: CommitListener | null ) => {
  listener = onCommit;
};

const globals = global as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: object };
if ( !globals.__REACT_DEVTOOLS_GLOBAL_HOOK__ ) {
  globals.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject: ( ) => 1,
    onCommitFiberRoot: ( _rendererId: number, root: unknown ) => listener?.( root ),
  };
}
