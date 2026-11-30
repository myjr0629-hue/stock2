import { VIEW_SCREENS, type ViewScreen } from './funnelSchema';

export function claimScreenView(path: string, day: string, storage: Pick<Storage, 'getItem' | 'setItem'>): ViewScreen | null {
  const route = /^(?:\/[^/]+)?\/app-view\/([^/]+)\/?$/.exec(path)?.[1];
  const screen = VIEW_SCREENS.find(name => name === route);
  if (!screen) return null;
  const key = `signumhq.view.${screen}.day`;
  if (storage.getItem(key) === day) return null;
  storage.setItem(key, day);
  return screen;
}
