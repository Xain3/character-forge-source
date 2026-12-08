import type {StartupPage, StudioSettings} from './workspaceTypes';

export const startupPage = (settings: StudioSettings): StartupPage =>
  settings.startup_page || (settings.open_character_on_startup === false ? 'home' : 'last_opened');
