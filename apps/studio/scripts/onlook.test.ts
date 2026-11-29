import { describe, expect, it } from 'bun:test';
import type { StudioEvent } from '@studio/events';
import { describeEvent, parseInvocation, pendingPermission, socketPathFor } from './onlook.js';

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
  it('prefers --socket, then ONLOOK_CONTROL_SOCKET, then the official state folder', () => {
    expect(socketPathFor({ socket: '/a.sock' }, { ONLOOK_CONTROL_SOCKET: '/b.sock' }, '/home/u')).toBe('/a.sock');
    expect(socketPathFor({}, { ONLOOK_CONTROL_SOCKET: '/b.sock' }, '/home/u')).toBe('/b.sock');
    expect(socketPathFor({}, {}, '/home/u')).toBe('/home/u/Library/Application Support/Onlook Studio/control.sock');
  });
});

describe('pendingPermission', () => {
  it('returns the newest request that nothing resolved', () => {
    const events = [requested('r1'), requested('r2', 'Run tests'), { type: 'permission.resolved', requestId: 'r2' } as unknown as StudioEvent];
    expect(pendingPermission(events)?.requestId).toBe('r1');
    expect(pendingPermission([requested('r1'), { type: 'permission.resolved', requestId: 'r1' } as unknown as StudioEvent])).toBeUndefined();
  });
});

describe('describeEvent', () => {
  it('prints the messages and permission requests, and nothing else', () => {
    expect(describeEvent({ type: 'message.user', text: 'hi' } as unknown as StudioEvent)).toBe('you: hi');
    expect(describeEvent({ type: 'text.end', text: 'done' } as unknown as StudioEvent)).toBe('agent: done');
    expect(describeEvent(requested('r9', 'Run tests'))).toBe('permission r9: Run tests');
    expect(describeEvent({ type: 'turn.started' } as unknown as StudioEvent)).toBeUndefined();
  });
});
