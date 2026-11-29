import { expect, test } from 'bun:test';
import { buildIdentity } from './build-kind.js';
import { spawnSync } from 'node:child_process';

test('source and official installs share the Onlook identity and data folder', () => {
  expect(buildIdentity(false)).toEqual({ appId: 'com.onlook.studio', productName: 'Onlook', dataFolder: 'Onlook Studio' });
  expect(buildIdentity(true)).toEqual(buildIdentity(false));
});

test('native module imports default to source without the explicit unit-test profile', () => {
  const result = spawnSync(process.execPath, ['--eval', `const { OFFICIAL_BUILD } = await import(${JSON.stringify(import.meta.resolve('./build-kind.js').replace(/\.js$/, '.ts'))}); process.stdout.write(String(OFFICIAL_BUILD));`], {
    env: { ...process.env, STUDIO_TEST_OFFICIAL_BUILD: '' }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('false');
});
