export type FeaturePaneType =
  | 'log-viewer'
  | 'ping-monitor'
  | 'file-server'
  | 'interface-traffic'
  | 'whois';

type PaneContentType = 'session' | FeaturePaneType;

export interface FeaturePaneInfo {
  id: string;
  type: FeaturePaneType;
  /**
   * A name that overrides the label belonging to `type`. No pane sets one
   * today (the Web Browser pane, which showed its site's host here, was
   * removed in v2.2).
   *
   * Left unset on purpose. The generic name is a property
   * of the type, not of the pane, so it is resolved through `t()` at render
   * time; storing the English name here is what used to leave a Japanese UI
   * with a "Log Viewer" tab hanging off a translated Features menu.
   */
  displayName?: string;
}

const FEATURE_PREFIXES: Record<FeaturePaneType, string> = {
  'log-viewer': 'lv-',
  'ping-monitor': 'pm-',
  'file-server': 'fs-',
  'interface-traffic': 'if-',
  'whois': 'wh-',
};

/**
 * The `chrome.tabBar` translation key naming each feature pane type. The same
 * keys already label the Features menu that opens these panes, so a tab and the
 * menu entry that produced it now read the same in every language.
 */
export const FEATURE_LABEL_KEYS = {
  'log-viewer': 'chrome.tabBar.logViewer',
  'ping-monitor': 'chrome.tabBar.pingMonitor',
  'file-server': 'chrome.tabBar.fileServer',
  'interface-traffic': 'chrome.tabBar.interfaceTraffic',
  'whois': 'chrome.tabBar.whois',
  // `as const` keeps the values literal so `t()` still type-checks the key;
  // `satisfies` keeps the map exhaustive when a new pane type is added.
} as const satisfies Record<FeaturePaneType, string>;

export function makeFeaturePaneId(type: FeaturePaneType): string {
  const prefix = FEATURE_PREFIXES[type];
  return `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getPaneContentType(id: string): PaneContentType {
  for (const [type, prefix] of Object.entries(FEATURE_PREFIXES)) {
    if (id.startsWith(prefix)) return type as FeaturePaneType;
  }
  return 'session';
}

export function isFeaturePane(id: string): boolean {
  return getPaneContentType(id) !== 'session';
}
