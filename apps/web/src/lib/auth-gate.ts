export type AuthViewState = 'loading' | 'unauthenticated' | 'authenticated';

/**
 * Resolves the UI gate state from auth bootstrap state.
 * Prevents pages from flashing signed-out screens or triggering unauthenticated
 * error states while the initial `/auth/refresh` bootstrap is still in flight.
 */
export function resolveAuthViewState(params: {
  isAuthLoading: boolean;
  isAuthenticated: boolean;
}): AuthViewState {
  if (params.isAuthLoading) {
    return 'loading';
  }
  if (!params.isAuthenticated) {
    return 'unauthenticated';
  }
  return 'authenticated';
}
