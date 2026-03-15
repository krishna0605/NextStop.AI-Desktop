export type UiMode = 'simple' | 'advanced';

export interface UiPreferences {
  mode: UiMode;
}

export const DEFAULT_UI_MODE: UiMode = 'simple';
