import { join } from 'node:path';
import type { ControlProject } from '@studio/events';
import { derivePillState, promptKeyFor } from '@studio/git-ui/derive';
import { agentCommandFor, agentSnapshotFor } from '../agent-host/index.js';
import { preferenceFor } from '../agent-host/preferences.js';
import { storedHarness } from '../agent-host/sessions.js';
import { readGitPillDefaults } from '../git-status/defaults.js';
import { gitStatusHost } from '../git-status/index.js';
import { log } from '../log/index.js';
import { readEnvSwitch } from '../env/switch.js';
import { stateRoot } from '../state/root.js';
import { isRemovingProject } from '../workspace/remove-project.js';
import { knownProject, listWorkspaces } from '../workspace/store.js';
import { handleControlRequest, type ControlDeps } from './handle.js';
import { shipTextFor } from './ship.js';
import { startControlSocket, type ControlSocket } from './server.js';

/** Off unless set to `1`; the socket lives in the state folder and is owner-only. */
const CONTROL_SWITCH = 'ONLOOK_CONTROL';
const CONTROL_SOCKET_NAME = 'control.sock';

let running: ControlSocket | undefined;

function projectsOf(): ControlProject[] {
  const rows = gitStatusHost()?.list() ?? {};
  const defaults = readGitPillDefaults();
  return listWorkspaces().flatMap((workspace) =>
    workspace.projects.map((project): ControlProject => {
      const harness = knownProject(project.workspacePath)?.harness;
      const model = harness === undefined ? undefined : preferenceFor(project.workspacePath, storedHarness(harness))?.model;
      const row = rows[project.workspacePath];
      const state = derivePillState(row, defaults);
      // The pill's own prompt, so `ship` names the same action the window's button would take.
      const pillKey = promptKeyFor(state);
      const shipPrompt = shipTextFor(pillKey, row?.measurement.baseBranch ?? '');
      const gitAction = pillKey === undefined ? state.id : pillKey.slice('gitStatus.prompt.'.length);
      return {
        displayName: project.name,
        workspace: workspace.name,
        path: project.workspacePath,
        branch: project.branchName,
        ...(harness === undefined ? {} : { harness }),
        ...(model === undefined ? {} : { model }),
        gitAction,
        ...(shipPrompt === undefined ? {} : { shipPrompt }),
        busy: agentSnapshotFor(project.workspacePath, { sinceSeq: Number.MAX_SAFE_INTEGER })?.isStreaming ?? false,
      };
    }),
  );
}

const deps: ControlDeps = {
  projects: projectsOf,
  snapshot: (path, sinceSeq) => agentSnapshotFor(path, sinceSeq === undefined ? {} : { sinceSeq }),
  // The same guard the window's `session.start` applies before it starts a Project's session.
  open: async (path) => {
    if (!knownProject(path) || isRemovingProject(path)) return;
    await agentCommandFor(path, { type: 'session.start', cwd: path });
  },
  command: agentCommandFor,
};

/** Called once the agent host is registered; a no-op unless `ONLOOK_CONTROL=1`. */
export function startControl(): void {
  if (readEnvSwitch(CONTROL_SWITCH) !== '1') return;
  const socketPath = join(stateRoot(), CONTROL_SOCKET_NAME);
  running = startControlSocket(socketPath, (line) => handleControlRequest(deps, line));
  log('control').info('control socket listening');
}

export function disposeControl(): void {
  running?.dispose();
  running = undefined;
}
