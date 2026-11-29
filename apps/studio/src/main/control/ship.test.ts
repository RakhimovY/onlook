import { describe, expect, it } from 'bun:test';
import { shipTextFor } from './ship.js';

describe('shipTextFor', () => {
  it('sends the commit and push, push and open-PR prompts, with the base filled in', () => {
    expect(shipTextFor('gitStatus.prompt.create-pr', 'main')).toBe('Open a pull request for this branch against main.');
    expect(shipTextFor('gitStatus.prompt.push', 'main')).toBe('Push this branch to GitHub.');
    expect(shipTextFor('gitStatus.prompt.upload-changes', 'main')).toBe('Commit and push my changes to the pull request.');
  });

  it('sends nothing for any other action, or when the pill offers none', () => {
    expect(shipTextFor('gitStatus.prompt.merge', 'main')).toBeUndefined();
    expect(shipTextFor('gitStatus.prompt.fix-checks', 'main')).toBeUndefined();
    expect(shipTextFor(undefined, 'main')).toBeUndefined();
  });
});
