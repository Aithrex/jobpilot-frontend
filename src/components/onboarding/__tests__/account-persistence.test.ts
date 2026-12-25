import { afterEach, expect, it } from 'vitest';
import {
  EMPTY_ANSWERS, EMPTY_DEFAULTS, ONBOARDING_STORAGE_KEY, ONBOARDING_SNOOZE_KEY,
  clearOnboardingSnooze, clearOnboardingState, isOnboardingSnoozed, loadOnboardingState,
  saveOnboardingState, snoozeOnboarding,
} from '../onboarding';

const signIn = (sub: string) =>
  localStorage.setItem('auth_token', 'fixture.' + btoa(JSON.stringify({ sub })) + '.fixture');
const state = { stepIndex: 2, resumeDone: true, answers: EMPTY_ANSWERS, defaults: EMPTY_DEFAULTS };
afterEach(() => localStorage.clear());

it('keeps wizard answers and dismissal with the account across sign-outs and redirects', () => {
  signIn('first@example.test');
  saveOnboardingState(state);
  snoozeOnboarding();
  expect(loadOnboardingState()).toEqual(state);
  expect(isOnboardingSnoozed()).toBe(true);
  localStorage.removeItem('auth_token');
  expect(loadOnboardingState()).toBeNull();
  signIn('second@example.test');
  expect(loadOnboardingState()).toBeNull();
  expect(isOnboardingSnoozed()).toBe(false);
  clearOnboardingSnooze();
  clearOnboardingState();
  signIn('first@example.test');
  expect(loadOnboardingState()).toEqual(state);
  expect(isOnboardingSnoozed()).toBe(true);
});

it('ignores legacy onboarding data with no verified owner', () => {
  localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
  localStorage.setItem(ONBOARDING_SNOOZE_KEY, '1');
  signIn('new@example.test');
  expect(loadOnboardingState()).toBeNull();
  expect(isOnboardingSnoozed()).toBe(false);
});
