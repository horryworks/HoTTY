export const STORAGE_KEYS = {
  HOST_TREE: 'hotty_host_tree',
  /** Saved credential sets (ADR-027), secrets DPAPI-encrypted. */
  CREDENTIAL_SETS: 'hotty_credential_sets',
  UI_GRID_COL_SIZES: (cols: number) => `hotty_ui_gridColSizes_${cols}`,
  UI_GRID_ROW_SIZES: (rows: number) => `hotty_ui_gridRowSizes_${rows}`,
  GCP_SHOW_INACCESSIBLE: 'hotty_gcp_show_inaccessible',
  GCP_SEARCH_QUERY: 'hotty_gcp_search_query',
  /** Prefix of the old per-pane Interface Traffic settings. Read once by the
   *  settings v37 migration (into `snmpDevices`) and then removed. */
  LEGACY_SNMP_TARGET_PREFIX: 'hotty_snmp_target_',
} as const;

/**
 * Namespace a localStorage base key by window label for multi-window isolation.
 *
 * The initial window keeps the legacy unsuffixed key so existing users' persisted
 * per-window state (pane layout, grid sizes, …) survives the upgrade; only
 * secondary windows get a `::<label>` suffix. Pass the label from
 * {@link ../utils/windowLabel WINDOW_LABEL}.
 */
export function windowScopedKey(base: string, label: string): string {
  return label === 'main' ? base : `${base}::${label}`;
}
