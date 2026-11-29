import { describe, expect, it } from 'bun:test';
import { isControlEnabled } from './enable.js';

const folder = '/state/Onlook Studio';
const none = () => false;
const present = (path: string) => path === `${folder}/control.enabled`;

describe('isControlEnabled', () => {
  it('is off by default', () => {
    expect(isControlEnabled(folder, {}, none)).toBe(false);
  });

  it('is on with ONLOOK_CONTROL=1 and off for any other value', () => {
    expect(isControlEnabled(folder, { ONLOOK_CONTROL: '1' }, none)).toBe(true);
    expect(isControlEnabled(folder, { ONLOOK_CONTROL: '0' }, none)).toBe(false);
  });

  it('is on when the state folder holds control.enabled, with no environment variable', () => {
    expect(isControlEnabled(folder, {}, present)).toBe(true);
  });

  it('looks for the file in the state folder only', () => {
    const looked: string[] = [];
    isControlEnabled(folder, {}, (path) => (looked.push(path), false));
    expect(looked).toEqual([`${folder}/control.enabled`]);
  });
});
