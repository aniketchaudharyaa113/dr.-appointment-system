import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAuthViewState } from '../src/lib/auth-gate.ts';

test('P1-10: resolveAuthViewState returns loading while auth bootstrap is in progress', () => {
  assert.equal(
    resolveAuthViewState({ isAuthLoading: true, isAuthenticated: false }),
    'loading',
  );
  assert.equal(
    resolveAuthViewState({ isAuthLoading: true, isAuthenticated: true }),
    'loading',
  );
});

test('P1-10: resolveAuthViewState returns unauthenticated only after loading completes without user', () => {
  assert.equal(
    resolveAuthViewState({ isAuthLoading: false, isAuthenticated: false }),
    'unauthenticated',
  );
  assert.equal(
    resolveAuthViewState({ isAuthLoading: false, isAuthenticated: true }),
    'authenticated',
  );
});
