import { describe, expect, it } from 'bun:test';
import type { StudioEvent } from '@studio/events';
import { openPermissionLines, openPermissions, parseInvocation, pendingPermission, permissionLines, SHIP_PROMPT, shipCommand, socketPathFor, transcriptLines } from './onlook.js';

type Request = Extract<StudioEvent, { type: 'permission.requested' }>;

const requested = (requestId: string, description?: string) =>
  ({ type: 'permission.requested', requestId, toolCallId: `t-${requestId}`, toolName: 'Bash', description, options: [] }) as unknown as StudioEvent;

/** The row a tool announces under its own id, as `tool.start` carries it once the backend has presented it. */
const started = (toolCallId: string, name: string, kind: string, target: string, input: unknown) =>
  ({ type: 'tool.start', toolCallId, name, kind, title: name, target, input, status: 'in_progress' }) as unknown as StudioEvent;

const ALLOW = { optionId: 'allow', label: 'Allow', kind: 'allow_once' };
const DENY = { optionId: 'deny', label: 'Deny', kind: 'reject_once' };

describe('parseInvocation', () => {
  it('keeps positionals in order and reads each value flag', () => {
    expect(parseInvocation(['send', 'Docs', 'fix the', 'tests', '--model', 'opus', '--effort', 'high'])).toEqual({
      positionals: ['send', 'Docs', 'fix the', 'tests'],
      flags: { model: 'opus', effort: 'high' },
    });
  });

  it('takes a flag value that starts with a dash as its value', () => {
    expect(parseInvocation(['wait', 'Docs', '--timeout', '30'])).toEqual({ positionals: ['wait', 'Docs'], flags: { timeout: '30' } });
  });
});

describe('socketPathFor', () => {
  const home = '/home/u';
  const official = `${home}/Library/Application Support/Onlook Studio/control.sock`;
  const source = `${home}/Library/Application Support/Onlook Studio Source/control.sock`;

  it('prefers --socket, then ONLOOK_CONTROL_SOCKET, without looking at the disk', () => {
    const none = () => false;
    expect(socketPathFor({ socket: '/a.sock' }, { ONLOOK_CONTROL_SOCKET: '/b.sock' }, home, none)).toBe('/a.sock');
    expect(socketPathFor({}, { ONLOOK_CONTROL_SOCKET: '/b.sock' }, home, none)).toBe('/b.sock');
  });

  it('uses whichever default socket exists, the official build first', () => {
    expect(socketPathFor({}, {}, home, (path) => path === source)).toBe(source);
    expect(socketPathFor({}, {}, home, () => true)).toBe(official);
  });

  it('names both default locations when neither exists', () => {
    expect(() => socketPathFor({}, {}, home, () => false)).toThrow(`${official} or ${source}`);
  });
});

describe('pendingPermission', () => {
  it('returns the newest request that nothing resolved', () => {
    const events = [requested('r1'), requested('r2', 'Run tests'), { type: 'permission.resolved', requestId: 'r2' } as unknown as StudioEvent];
    expect(pendingPermission(events)?.requestId).toBe('r1');
    expect(pendingPermission([requested('r1'), { type: 'permission.resolved', requestId: 'r1' } as unknown as StudioEvent])).toBeUndefined();
  });
});

describe('openPermissions', () => {
  it('lists every request that nothing resolved, oldest first', () => {
    const resolved = (requestId: string) => ({ type: 'permission.resolved', requestId }) as unknown as StudioEvent;
    expect(openPermissions([requested('r1'), requested('r2'), resolved('r1')]).map((event) => event.requestId)).toEqual(['r2']);
    expect(openPermissions([requested('r1'), requested('r2')]).map((event) => event.requestId)).toEqual(['r1', 'r2']);
  });
});

describe('permissionLines', () => {
  it('shows a Claude Bash request as the window does: the command, its description and the options', () => {
    // Claude carries the description in the tool input, not on the request.
    const events = [
      started('c1', 'Bash', 'execute', 'npm test', { command: 'npm test', description: 'Run the unit tests' }),
      { ...requested('r1'), toolCallId: 'c1', options: [ALLOW, DENY] } as unknown as StudioEvent,
    ];
    expect(permissionLines(events[1] as Request, events)).toEqual([
      'permission r1: Bash',
      '  command: npm test',
      '  description: Run the unit tests',
      '  options: Allow (allow_once); Deny (reject_once)',
    ]);
  });

  it('shows a Codex command approval with the reason Codex gives for it', () => {
    const events = [
      started('x1', 'Bash', 'execute', 'pnpm build', { command: 'pnpm build', cwd: '/p' }),
      { ...requested('r2', 'Allow pnpm build to write dist?'), toolCallId: 'x1', toolName: 'commandExecution', options: [ALLOW, DENY] } as unknown as StudioEvent,
    ];
    expect(permissionLines(events[1] as Request, events)).toEqual([
      'permission r2: Bash',
      '  command: pnpm build',
      '  description: Allow pnpm build to write dist?',
      '  options: Allow (allow_once); Deny (reject_once)',
    ]);
  });

  it('shows a Codex file change by the path it would write', () => {
    const events = [
      started('f1', 'Edit', 'edit', 'src/app.tsx', { changes: [{ path: '/p/src/app.tsx' }] }),
      { ...requested('r3'), toolCallId: 'f1', toolName: 'fileChange', options: [ALLOW, DENY] } as unknown as StudioEvent,
    ];
    expect(permissionLines(events[1] as Request, events)).toEqual([
      'permission r3: Edit',
      '  file: /p/src/app.tsx',
      '  options: Allow (allow_once); Deny (reject_once)',
    ]);
  });

  it('names a destructive git class and the decision reason', () => {
    const events = [
      started('d1', 'Bash', 'execute', 'git push --force', { command: 'git push --force' }),
      { ...requested('r4'), toolCallId: 'd1', destructiveClass: 'force_push', decisionReason: 'Rewrites remote history', options: [] } as unknown as StudioEvent,
    ];
    expect(permissionLines(events[1] as Request, events)).toEqual([
      'permission r4: Bash',
      '  command: git push --force',
      '  destructive: force_push',
      '  reason: Rewrites remote history',
    ]);
  });

  it('shows a question with its option labels', () => {
    const question = { question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] };
    const event = { type: 'permission.requested', requestId: 'q1', toolCallId: 'q1', toolName: 'AskUserQuestion', questions: [question], options: [] } as unknown as StudioEvent;
    expect(permissionLines(event as Request, [event])).toEqual([
      'permission q1: AskUserQuestion',
      '  question: Which color?',
      '  options: Red; Blue',
    ]);
  });
});

describe('permissionLines when no tool row was announced', () => {
  // Codex's approval requests can arrive with only their own input, as `appserver/session.ts` sends them.
  it('takes the command from the request input, as Codex sends it', () => {
    const request = { ...requested('r5', 'Allow pnpm build?'), toolName: 'commandExecution', input: { command: 'pnpm build', cwd: '/p' }, options: [ALLOW, DENY] } as unknown as Request;
    expect(permissionLines(request, [request])).toEqual([
      'permission r5: Bash',
      '  command: pnpm build',
      '  description: Allow pnpm build?',
      '  options: Allow (allow_once); Deny (reject_once)',
    ]);
  });

  it('lists every path of a multi-file change from the request input', () => {
    const request = { ...requested('r6'), toolName: 'fileChange', input: { changes: [{ path: '/p/a.ts' }, { path: '/p/b.ts' }] }, options: [ALLOW, DENY] } as unknown as Request;
    expect(permissionLines(request, [request])).toEqual([
      'permission r6: Edit',
      '  file: /p/a.ts',
      '  file: /p/b.ts',
      '  options: Allow (allow_once); Deny (reject_once)',
    ]);
  });
});

describe('permissionLines for a multi-file change', () => {
  it('lists every path in the row input, not only the first target', () => {
    const events = [
      started('f2', 'Edit', 'edit', '/p/a.ts', { changes: [{ path: '/p/a.ts' }, { path: '/p/b.ts' }] }),
      { ...requested('r7'), toolCallId: 'f2', toolName: 'fileChange', options: [] } as unknown as StudioEvent,
    ];
    expect(permissionLines(events[1] as Request, events)).toEqual(['permission r7: Edit', '  file: /p/a.ts', '  file: /p/b.ts']);
  });
});

describe('openPermissionLines', () => {
  it('prints each open request with its details, and nothing for a resolved one', () => {
    const events = [
      started('c1', 'Bash', 'execute', 'ls', { command: 'ls' }),
      { ...requested('r1'), toolCallId: 'c1', options: [] } as unknown as StudioEvent,
      requested('r2'),
      { type: 'permission.resolved', requestId: 'r2' } as unknown as StudioEvent,
    ];
    expect(openPermissionLines(events)).toEqual(['permission r1: Bash', '  command: ls']);
  });
});

describe('transcriptLines', () => {
  it('prints the messages, permission requests and the agent text, from its end or its deltas', () => {
    const events = [
      { type: 'message.user', text: 'hi' },
      { type: 'text.start', blockId: 'a' },
      { type: 'text.delta', blockId: 'a', delta: 'po' },
      { type: 'text.delta', blockId: 'a', delta: 'ng' },
      { type: 'text.start', blockId: 'b' },
      { type: 'text.end', blockId: 'b', text: 'done' },
      { type: 'turn.started' },
    ] as unknown as StudioEvent[];
    expect(transcriptLines([...events, requested('r9', 'Run tests')])).toEqual([
      'you: hi',
      'agent: pong',
      'agent: done',
      'permission r9: Bash',
      '  description: Run tests',
    ]);
  });

  it('takes a request its command from a row announced before the cut', () => {
    const all = [started('t-r1', 'Bash', 'execute', 'npm test', { command: 'npm test' }), requested('r1')];
    expect(transcriptLines(all.slice(1), all)).toEqual(['permission r1: Bash', '  command: npm test']);
  });
});

describe('transcriptLines with an empty text.end', () => {
  // Codex ends each agent message with an empty text.end after its deltas (appserver/translate.ts).
  const codex = [
    { seq: 1, type: 'text.start', blockId: 'item-1' },
    { seq: 2, type: 'text.delta', blockId: 'item-1', delta: 'Hel' },
    { seq: 3, type: 'text.delta', blockId: 'item-1', delta: 'lo' },
    { seq: 4, type: 'text.end', blockId: 'item-1', text: '' },
  ] as unknown as StudioEvent[];

  it('keeps the deltas when the end is empty, in a full read', () => {
    expect(transcriptLines(codex)).toEqual(['agent: Hello']);
  });

  it('prints the tail across a cut, with the empty end adding nothing', () => {
    expect(transcriptLines(codex.filter((event) => event.seq > 2))).toEqual(['agent: lo']);
    expect(transcriptLines(codex.filter((event) => event.seq > 1))).toEqual(['agent: Hello']);
    expect(transcriptLines(codex.filter((event) => event.seq > 4))).toEqual([]);
  });
});

describe('transcriptLines across a cut', () => {
  const events = [
    { seq: 1, type: 'text.start', blockId: 'a' },
    { seq: 2, type: 'text.delta', blockId: 'a', delta: 'po' },
    { seq: 3, type: 'text.delta', blockId: 'a', delta: 'ng' },
    { seq: 4, type: 'text.end', blockId: 'a', text: 'pong' },
  ] as unknown as StudioEvent[];
  const after = (since: number) => events.filter((event) => event.seq > since);

  it('prints the tail of a block whose start is before the cut, and its end adds nothing twice', () => {
    expect(transcriptLines(after(2))).toEqual(['agent: ng']);
    expect(transcriptLines(after(1))).toEqual(['agent: pong']);
    expect(transcriptLines(after(3))).toEqual([]);
    expect(transcriptLines(after(0))).toEqual(['agent: pong']);
  });
});

describe('ship', () => {
  it('sends exactly the fixed prompt, and nothing that picks it from the git state', () => {
    expect(SHIP_PROMPT).toBe('Commit all current changes, push this branch, and open a pull request against the base branch if there is none yet. Do not merge.');
    expect(shipCommand()).toEqual({ type: 'prompt', text: SHIP_PROMPT });
  });
});
