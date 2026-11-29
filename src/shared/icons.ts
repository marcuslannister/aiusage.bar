export const ICON_NAMES = {
  refresh: "ri:refresh-line",
  next: "ri:skip-forward-fill",
  plus: "ri:add-line",
  clock: "ri:time-line",
  circle: "ri:circle-fill",
  signal: "ri:signal-tower-line",
  speed: "ri:speed-up-line",
  image: "ri:image-line",
  chat: "ri:chat-3-line",
  user: "ri:user-3-line",
  text: "ri:file-text-line",
  file: "ri:file-line",
  share: "ri:share-line",
  network: "ri:arrow-up-down-line",
  timer: "ri:timer-line",
  clipboard: "ri:clipboard-line",
  history: "ri:history-line",
  key: "ri:key-2-line",
  close: "ri:close-line",
  more: "ri:more-line",
  bars: "ri:bar-chart-line",
  back: "ri:arrow-left-s-line",
  edit: "ri:edit-line",
  trash: "ri:delete-bin-line",
  server: "ri:server-line",
  route: "ri:route-line",
  links: "ri:links-line",
  globe: "ri:global-line",
  coins: "ri:coins-line",
  external: "ri:arrow-right-up-line",
} as const;

export type IconName = keyof typeof ICON_NAMES;

// Icon paths from Remix Icon (Apache-2.0).
export const SVG_BODIES = {
  speed:
    '<path fill="currentColor" d="M20 13c0 2.21-.895 4.21-2.343 5.657l1.414 1.414A9.97 9.97 0 0 0 22 13c0-5.523-4.477-10-10-10S2 7.477 2 13a9.97 9.97 0 0 0 2.929 7.071l1.414-1.414A8 8 0 1 1 20 13m-4.707-4.707l-4.5 4.5l1.414 1.414l4.5-4.5z"/>',
} as const;
