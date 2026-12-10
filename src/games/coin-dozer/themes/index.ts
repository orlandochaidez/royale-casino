/** Theme registry. Add a skin: write a DozerTheme and list it here. */
import type { DozerTheme } from './types';
import { christmas } from './christmas';
import { neon, dragon, ocean, halloween } from './others';

export const THEMES: DozerTheme[] = [christmas, neon, dragon, ocean, halloween];
export const DEFAULT_THEME = 'christmas';
export const getTheme = (id: string): DozerTheme => THEMES.find((t) => t.id === id) ?? christmas;
export type { DozerTheme } from './types';
