#!/usr/bin/env bun
// `bun apps/studio/scripts/onlook.ts <command>`: drives Onlook through its local control socket (ONLOOK_CONTROL=1).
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
} from '@studio/events';
import { t } from '@studio/i18n';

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

export function socketPathFor(flags: Record<string, string>, env: NodeJS.ProcessEnv, home: string): string {
  return flags.socket ?? env.ONLOOK_CONTROL_SOCKET ?? join(home, 'Library', 'Application Support', 'Onlook Studio', 'control.sock');
}

/** The newest permission request no `permission.resolved` has answered, or `undefined`. */
export function pendingPermission(events: readonly StudioEvent[]): Extract<StudioEvent, { type: 'permission.requested' }> | undefined {
  const open = new Map<string, Extract<StudioEvent, { type: 'permission.requested' }>>();
  for (const event of events) {
    if (event.type === 'permission.requested') open.set(event.requestId, event);
    else if (event.type === 'permission.resolved') open.delete(event.requestId);
  }
  return [...open.values()].at(-1);
}

/** The window's own text for each event `read` prints; anything else is not printed. */
export function describeEvent(event: StudioEvent): string | undefined {
  if (event.type === 'message.user') return `you: ${event.text}`;
  if (event.type === 'text.end') return `agent: ${event.text}`;
  if (event.type === 'permission.requested') return `permission ${event.requestId}: ${event.title ?? event.toolName}`;
  return undefined;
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
  const send = (project: string, command: ControlCommand): Promise<unknown> => call(socket, { op: 'command', project, command });
  const snapshot = (project: string, sinceSeq?: number): Promise<AgentSnapshot> =>
    call(socket, { op: 'snapshot', project, ...(sinceSeq === undefined ? {} : { sinceSeq }) }) as Promise<AgentSnapshot>;
  const projects = (): Promise<ControlProject[]> => call(socket, { op: 'projects' }) as Promise<ControlProject[]>;
  const findProject = async (query: string | undefined): Promise<ControlProject> => {
    if (query === undefined) throw new Error('a project is required');
    const resolved = resolveControlProject(await projects(), query.startsWith('.') || query.startsWith('/') ? resolve(query) : query);
    if (!resolved.ok) throw new Error(resolved.error);
    return resolved.project;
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
      const project = await findProject(rest[0]);
      await send(project.path, { type: 'session.newChat' });
      return 0;
    }
    case 'send': {
      const project = await findProject(sub);
      const text = rest.join(' ');
      if (text === '') throw new Error('usage: send <project> "<text>" [--model M] [--effort E]');
      if (flags.model !== undefined) await send(project.path, { type: 'session.setModel', model: flags.model });
      if (flags.effort !== undefined) await send(project.path, { type: 'session.setEffort', effort: flags.effort });
      const accepted = (await send(project.path, { type: 'prompt', text })) as { accepted: boolean };
      if (!accepted.accepted) throw new Error(`Onlook did not accept the prompt for ${project.displayName}`);
      return 0;
    }
    case 'wait': {
      const project = await findProject(sub);
      const deadline = Date.now() + Number(flags.timeout ?? 600) * 1000;
      for (;;) {
        const state = await snapshot(project.path, Number.MAX_SAFE_INTEGER);
        if (state.needsAttention === true || state.questionParkedSince !== undefined) return 2;
        if (!state.isStreaming) return 0;
        if (Date.now() >= deadline) throw new Error(`timed out waiting for ${project.displayName}`);
        await sleep(500);
      }
    }
    case 'read': {
      const project = await findProject(sub);
      const state = await snapshot(project.path, Number(flags.since ?? 0));
      for (const event of state.events) {
        const line = describeEvent(event);
        if (line !== undefined) console.log(line);
      }
      console.error(`seq ${state.lastSeq}`);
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
      const answer = (await send(project.path, { type: 'permission.respond', requestId: pending.requestId, optionId: option.optionId })) as { accepted: boolean };
      if (!answer.accepted) throw new Error('Onlook did not accept the answer');
      return 0;
    }
    case 'ship': {
      const project = await findProject(sub);
      const text = t('gitStatus.prompt.create-pr', { base: project.baseBranch ?? '' });
      const accepted = (await send(project.path, { type: 'prompt', text })) as { accepted: boolean };
      if (!accepted.accepted) throw new Error(`Onlook did not accept the prompt for ${project.displayName}`);
      return 0;
    }
    default:
      throw new Error('usage: onlook projects | chats <project> | chat new <project> | send <project> "<text>" | wait <project> | read <project> | approve|deny <project> | ship <project>');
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
