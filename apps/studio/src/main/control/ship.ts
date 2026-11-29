import type { PillPromptKey } from '@studio/git-ui/derive';
import { t } from '@studio/i18n';

/** The only git-pill prompts `ship` sends: commit and push, push, open a pull request. */
const SHIP_KEYS: readonly PillPromptKey[] = ['gitStatus.prompt.upload-changes', 'gitStatus.prompt.push', 'gitStatus.prompt.create-pr'];

/** The text `ship` sends for the pill's prompt, or `undefined` when the pill's action is anything else. */
export function shipTextFor(key: PillPromptKey | undefined, base: string): string | undefined {
  if (key === undefined || !SHIP_KEYS.includes(key)) return undefined;
  return t(key, { base });
}
