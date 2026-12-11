/**
 * localStorage keys written by features that v2.2 removed (ADR-029): the
 * built-in AI's provider choices and sign-in details, and the Web Browser
 * pane's bookmarks. Nothing reads them any more. They are deleted once, by the
 * settings migration that drops the same features' settings, so the Gemini
 * OAuth client secret in particular does not linger in the profile.
 */

const AI_PROVIDERS = ['openai', 'anthropic', 'gemini', 'local', 'vertexai'] as const;

export const RETIRED_STORAGE_KEYS: readonly string[] = [
  'hotty_gemini_client_id',
  'hotty_gemini_client_secret',
  'hotty_gemini_language',
  'hotty_vertexai_project_id',
  'hotty_vertexai_location',
  'hotty_vertexai_auth_type',
  'hotty_vertexai_key_file_path',
  'hotty_vertexai_selected_region',
  'hotty_ai_selected_model',
  ...AI_PROVIDERS.map((p) => `hotty_ai_selected_model_${p}`),
  'hotty_ai_explicit_logout',
  // Web Browser bookmarks (the SessionDialog "Web" tab).
  'hotty-bookmarks',
];

/** Delete every retired key. Storage that cannot be reached is left alone. */
export function removeRetiredStorage(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  for (const key of RETIRED_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage unavailable (private mode / quota) — nothing to clean.
    }
  }
}
