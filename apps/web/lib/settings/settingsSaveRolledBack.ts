import type { SettingsTabOutcome } from '../types.ts';

export class SettingsSaveRolledBack extends Error {
  constructor(readonly outcome: Exclude<SettingsTabOutcome, 'ok'>) {
    super('Settings save rolled back');
  }
}
