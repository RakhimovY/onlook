import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readEnvSwitch } from '../env/switch.js';

const CONTROL_SWITCH = 'ONLOOK_CONTROL';
/** Read at launch from the state folder. A packaged app opened from the Dock gets no environment variables. */
const CONTROL_OPT_IN_FILE = 'control.enabled';

/** Off unless `ONLOOK_CONTROL=1` is set or the state folder holds `control.enabled`. */
export function isControlEnabled(stateFolder: string, env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): boolean {
  return readEnvSwitch(CONTROL_SWITCH, env) === '1' || exists(join(stateFolder, CONTROL_OPT_IN_FILE));
}
