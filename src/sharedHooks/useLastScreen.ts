import useRoutesToHere from "./useRoutesToHere";

// The name of the screen this one was opened from
const useLastScreen = ( ): string | undefined => useRoutesToHere( ).at( -2 )?.name;

export default useLastScreen;
