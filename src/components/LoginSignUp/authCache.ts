interface AuthCache {
  isLoggedIn: boolean | null;
  lastChecked: number | null;
  cacheTimeout: number;
}

/**
 * Cache for AuthenticationService's isLoggedIn, to avoid making too many calls
 * to getItem. Signing in or out clears it (clearAuthCache).
 */
const authCache: AuthCache = {
  isLoggedIn: null,
  lastChecked: null,
  cacheTimeout: 5000,
};

/**
 * What isLoggedIn last answered, however long ago, or null when it hasn't since
 * the last sign-in or sign-out. For drawing with right away: check with
 * isLoggedIn too.
 */
export const lastKnownLoggedIn = ( ): boolean | null => authCache.isLoggedIn;

export default authCache;
