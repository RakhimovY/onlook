#!/usr/bin/env bun
// `bun apps/studio/scripts/onlook.ts <command>`: drives Onlook through its local control socket (ONLOOK_CONTROL=1).
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  resolveControlProject,
  type AgentSnapshot,
  type ControlCommand,
  type ControlProject,
  type ControlRequest,
  type ControlResponse,
  type StudioEvent,
  type ToolKind,
} from '@studio/events';

export interface Invocation {
  positionals: string[];
  flags: Record<string, string>;
}

const VALUE_FLAGS = new Set(['socket', 'model', 'effort', 'timeout', 'since']);

/** Every flag takes a value; anything else is a positional. */
export function parseInvocation(argv: readonly string[]): Invocation {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const name = arg.startsWith('--') ? arg.slice(2) : undefined;
    if (name !== undefined && VALUE_FLAGS.has(name)) {
      flags[name] = argv[i + 1] ?? '';
      i += 1;
    } else positionals.push(arg);
  }
  return { positionals, flags };
}

/** `--socket` or `ONLOOK_CONTROL_SOCKET`, else the one default socket that exists: the official build's, then the source build's. */
export function socketPathFor(flags: Record<string, string>, env: NodeJS.ProcessEnv, home: string, exists: (path: string) => boolean = existsSync): string {
  const explicit = flags.socket ?? env.ONLOOK_CONTROL_SOCKET;
  if (explicit !== undefined) return explicit;
  const candidates = ['Onlook Studio', 'Onlook Studio Source'].map((folder) => join(home, 'Library', 'Application Support', folder, 'control.sock'));
  const found = candidates.find(exists);
  if (found === undefined) throw new Error(`no control socket at ${candidates.join(' or ')}; start Onlook with ONLOOK_CONTROL=1, or pass --socket`);
  return found;
}

type PermissionRequest = Extract<StudioEvent, { type: 'permission.requested' }>;

/** The requests no `permission.resolved` has answered, oldest first. */
export function openPermissions(events: readonly StudioEvent[]): PermissionRequest[] {
  const open = new Map<string, PermissionRequest>();
  for (const event of events) {
    if (event.type === 'permission.requested') open.set(event.requestId, event);
    else if (event.type === 'permission.resolved') open.delete(event.requestId);
  }
  return [...open.values()];
}

/** The newest permission request no `permission.resolved` has answered, or `undefined`. */
export function pendingPermission(events: readonly StudioEvent[]): PermissionRequest | undefined {
  return openPermissions(events).at(-1);
}

const PATH_KINDS: ReadonlySet<ToolKind> = new Set(['read', 'edit', 'delete', 'move']);

/** The tool row a request was announced under, folded from its `tool.start` and `tool.update` events. */
type Row = { name?: string; kind?: ToolKind; target?: string; input?: unknown };

function rowOf(toolCallId: string, events: readonly StudioEvent[]): Row {
  const row: Row = {};
  for (const event of events) {
    if ((event.type !== 'tool.start' && event.type !== 'tool.update') || event.toolCallId !== toolCallId) continue;
    if (event.type === 'tool.start') {
      row.name = event.name;
      row.kind = event.kind;
    }
    if (event.target !== undefined) row.target = event.target;
    if (event.input !== undefined) row.input = event.input;
  }
  return row;
}

/** The name and kind a request's tool shows under when no row announced it. */
const UNROWED_TOOLS: Readonly<Record<string, { name: string; kind: ToolKind }>> = {
  Bash: { name: 'Bash', kind: 'execute' },
  commandExecution: { name: 'Bash', kind: 'execute' },
  Edit: { name: 'Edit', kind: 'edit' },
  fileChange: { name: 'Edit', kind: 'edit' },
};

/** The row a request shows under. Codex can send an approval with only its own input, so the request stands in for a missing row. */
function rowFor(request: PermissionRequest, events: readonly StudioEvent[]): Row & { name: string } {
  const row = rowOf(request.toolCallId, events);
  if (row.name !== undefined) return { ...row, name: row.name };
  const unrowed = UNROWED_TOOLS[request.toolName];
  return { ...row, name: unrowed?.name ?? request.toolName, kind: unrowed?.kind, input: row.input ?? request.input };
}

/** What the request acts on: a change lists every one of its paths, a command is its text. */
function targetsOf(row: Row): string[] {
  const input = row.input as { changes?: unknown; command?: unknown } | undefined;
  const changes = input?.changes;
  if (Array.isArray(changes)) {
    const paths = changes.flatMap((change: unknown) => {
      const path = (change as { path?: unknown } | null)?.path;
      return typeof path === 'string' ? [path] : [];
    });
    if (paths.length > 0) return paths;
  }
  if (row.target !== undefined) return [row.target];
  return typeof input?.command === 'string' ? [input.command] : [];
}

/** The window's approval card as lines. `events` must include the request's tool row. */
export function permissionLines(request: PermissionRequest, events: readonly StudioEvent[]): string[] {
  const head = `permission ${request.requestId}:`;
  if (request.questions !== undefined) {
    return [`${head} ${request.toolName}`, ...request.questions.flatMap((question) => [`  question: ${question.question}`, `  options: ${question.options.map((option) => option.label).join('; ')}`])];
  }
  const row = rowFor(request, events);
  const input = (row.input ?? request.input) as { description?: unknown } | undefined;
  const description = request.description ?? (typeof input?.description === 'string' ? input.description : undefined);
  const label = row.kind === 'execute' ? 'command' : row.kind !== undefined && PATH_KINDS.has(row.kind) ? 'file' : 'target';
  return [
    `${head} ${row.name}`,
    ...targetsOf(row).map((target) => `  ${label}: ${target}`),
    ...(description === undefined ? [] : [`  description: ${description}`]),
    ...(request.destructiveClass === undefined ? [] : [`  destructive: ${request.destructiveClass}`]),
    ...(request.decisionReason === undefined ? [] : [`  reason: ${request.decisionReason}`]),
    ...(request.options.length === 0 ? [] : [`  options: ${request.options.map((option) => `${option.label} (${option.kind})`).join('; ')}`]),
  ];
}

/** Every open request in the transcript, with the details `permissionLines` gives. */
export function openPermissionLines(events: readonly StudioEvent[]): string[] {
  return openPermissions(events).flatMap((request) => permissionLines(request, events));
}

/** What `read` prints. `context` is every event, so a cut request still finds its tool row. */
export function transcriptLines(events: readonly StudioEvent[], context: readonly StudioEvent[] = events): string[] {
  const lines: string[] = [];
  const blocks = new Map<string, { line: number; text: string; whole: boolean }>();
  const block = (blockId: string, whole: boolean) => {
    let found = blocks.get(blockId);
    if (found === undefined) {
      found = { line: lines.push('') - 1, text: '', whole };
      blocks.set(blockId, found);
    }
    return found;
  };
  for (const event of events) {
    if (event.type === 'message.user') lines.push(`you: ${event.text}`);
    else if (event.type === 'permission.requested') lines.push(...permissionLines(event, context));
    else if (event.type === 'text.start') block(event.blockId, true);
    else if (event.type === 'text.delta') block(event.blockId, false).text += event.delta;
    // The end's text is the whole block, so it replaces the deltas only when their start was seen too.
    else if (event.type === 'text.end') {
      const found = blocks.get(event.blockId);
      // Codex ends a block with an empty text: its deltas already carried the words, so an empty end keeps them.
      if (found?.whole === true && event.text !== '') found.text = event.text;
    }
  }
  for (const found of blocks.values()) if (found.text !== '') lines[found.line] = `agent: ${found.text}`;
  return lines.filter((line) => line !== '');
}

/** The one prompt `ship` sends; it is English and used as is. */
export const SHIP_PROMPT = 'Commit all current changes, push this branch, and open a pull request against the base branch if there is none yet. Do not merge.';

export function shipCommand(): ControlCommand {
  return { type: 'prompt', text: SHIP_PROMPT };
}

export function call(socketPath: string, request: ControlRequest): Promise<unknown> {
  return new Promise((settle, reject) => {
    const client = connect(socketPath);
    let buffered = '';
    client.setEncoding('utf8');
    client.on('connect', () => client.write(`${JSON.stringify(request)}\n`));
    client.on('data', (chunk: string) => {
      buffered += chunk;
      const newline = buffered.indexOf('\n');
      if (newline === -1) return;
      client.end();
      const response = JSON.parse(buffered.slice(0, newline)) as ControlResponse;
      if (response.ok) settle(response.result);
      else reject(new Error(response.error));
    });
    client.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
        reject(new Error(`Onlook is not listening on ${socketPath}; start it with ONLOOK_CONTROL=1`));
        return;
      }
      reject(error);
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function run(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const { positionals, flags } = parseInvocation(argv);
  const socket = socketPathFor(flags, env, homedir());
  const [verb, sub, ...rest] = positionals;
  const snapshot = (project: string, sinceSeq?: number): Promise<AgentSnapshot> =>
    call(socket, { op: 'snapshot', project, ...(sinceSeq === undefined ? {} : { sinceSeq }) }) as Promise<AgentSnapshot>;
  const projects = (): Promise<ControlProject[]> => call(socket, { op: 'projects' }) as Promise<ControlProject[]>;
  const findProject = async (query: string | undefined): Promise<ControlProject> => {
    if (query === undefined) throw new Error('a project is required');
    const resolved = resolveControlProject(await projects(), query.startsWith('.') || query.startsWith('/') ? resolve(query) : query);
    if (!resolved.ok) throw new Error(resolved.error);
    return resolved.project;
  };
  // Every command goes through here: a refusal is an error, so the exit code never reports a command that did not happen.
  const act = async (project: ControlProject, command: ControlCommand): Promise<void> => {
    const answer = (await call(socket, { op: 'command', project: project.path, command })) as { accepted: boolean };
    if (!answer.accepted) throw new Error(`Onlook refused ${command.type} for ${project.displayName}`);
  };

  switch (verb) {
    case 'projects': {
      for (const p of await projects()) {
        console.log([p.displayName, p.branch, p.harness ?? '-', p.model ?? '-', p.busy ? 'busy' : 'idle', p.path].join('\t'));
      }
      return 0;
    }
    case 'chats': {
      const project = await findProject(sub);
      const state = await snapshot(project.path, Number.MAX_SAFE_INTEGER);
      console.log([state.sessionId ?? 'no-chat', state.isStreaming ? 'busy' : 'idle', `seq ${state.lastSeq}`].join('\t'));
      return 0;
    }
    case 'chat': {
      if (sub !== 'new') throw new Error('usage: chat new <project>');
      await act(await findProject(rest[0]), { type: 'session.newChat' });
      return 0;
    }
    case 'send': {
      const project = await findProject(sub);
      const text = rest.join(' ');
      if (text === '') throw new Error('usage: send <project> "<text>" [--model M] [--effort E]');
      if (flags.model !== undefined) await act(project, { type: 'session.setModel', model: flags.model });
      if (flags.effort !== undefined) await act(project, { type: 'session.setEffort', effort: flags.effort });
      await act(project, { type: 'prompt', text });
      return 0;
    }
    case 'wait': {
      const project = await findProject(sub);
      const deadline = Date.now() + Number(flags.timeout ?? 600) * 1000;
      for (;;) {
        const state = await snapshot(project.path, Number.MAX_SAFE_INTEGER);
        if (state.needsAttention === true || state.questionParkedSince !== undefined) {
          for (const line of openPermissionLines((await snapshot(project.path, 0)).events)) console.log(line);
          return 2;
        }
        if (!state.isStreaming) return 0;
        if (Date.now() >= deadline) throw new Error(`timed out waiting for ${project.displayName}`);
        await sleep(500);
      }
    }
    case 'read': {
      const project = await findProject(sub);
      const since = Number(flags.since ?? 0);
      const state = await snapshot(project.path, since);
      const context = since === 0 ? state.events : (await snapshot(project.path, 0)).events;
      for (const line of transcriptLines(state.events, context)) console.log(line);
      console.error(`seq ${state.lastSeq}`);
      return 0;
    }
    case 'pending': {
      const project = await findProject(sub);
      for (const line of openPermissionLines((await snapshot(project.path, 0)).events)) console.log(line);
      return 0;
    }
    case 'approve':
    case 'deny': {
      const project = await findProject(sub);
      const pending = pendingPermission((await snapshot(project.path, 0)).events);
      if (pending === undefined) throw new Error(`no permission is waiting in ${project.displayName}`);
      if (pending.questions !== undefined) throw new Error('a question is waiting; answer it with send');
      const option = pending.options.find((o) => (verb === 'approve' ? o.kind === 'allow_once' : o.kind === 'reject_once'));
      if (option === undefined) throw new Error(`the permission offers no ${verb === 'approve' ? 'allow' : 'reject'} option`);
      await act(project, { type: 'permission.respond', requestId: pending.requestId, optionId: option.optionId });
      return 0;
    }
    case 'ship': {
      const project = await findProject(sub);
      await act(project, shipCommand());
      return 0;
    }
    default:
      throw new Error('usage: onlook projects | chats <project> | chat new <project> | send <project> "<text>" | wait <project> | read <project> | pending <project> | approve|deny <project> | ship <project>');
  }
}

if (import.meta.main) {
  run(process.argv.slice(2), process.env).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
