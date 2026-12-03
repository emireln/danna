// The support page: a coffee for the developer. It opens in the browser, outside Danna.
import { bridge } from './bridge';

export const SUPPORT_URL = 'https://buymeacoffee.com/emireln';
export const HUB_URL = 'https://hub.danna.run/';

/** Opens the support page. The desktop app opens it in the system browser; the browser preview opens a new tab. */
export function openSupport(): void {
  if (bridge) void bridge.openExternal(SUPPORT_URL);
  else window.open(SUPPORT_URL, '_blank', 'noopener,noreferrer');
}

/** Opens the Danna web hub in the system browser (or a new tab in the web preview). */
export function openHub(): void {
  if (bridge) void bridge.openExternal(HUB_URL);
  else window.open(HUB_URL, '_blank', 'noopener,noreferrer');
}
