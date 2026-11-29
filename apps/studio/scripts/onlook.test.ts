import { describe, expect, it } from 'bun:test';
import type { StudioEvent } from '@studio/events';
import { parseInvocation, pendingPermission, socketPathFor, transcriptLines } from './onlook.js';

const requested = (requestId: string, title?: string) =>
  ({ type: 'permission.requested', requestId, title, toolName: 'Bash', options: [] }) as unknown as StudioEvent;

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
    expect(transcriptLines([...events, requested('r9', 'Run tests')])).toEqual(['you: hi', 'agent: pong', 'agent: done', 'permission r9: Run tests']);
  });
});
