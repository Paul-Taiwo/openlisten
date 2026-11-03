import { DEFAULT_SIGNUP_SETTINGS } from '../constants.ts';
import type { AdminSettings, SignupSettings } from '../types.ts';

export function signupSettings(settings: AdminSettings): SignupSettings {
  return { ...DEFAULT_SIGNUP_SETTINGS, ...settings.signup };
}
