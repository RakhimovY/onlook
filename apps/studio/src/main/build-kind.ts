import { devSwitches } from './env/dev-switches.js';
declare const __OFFICIAL_BUILD__: boolean;

export const OFFICIAL_BUILD = typeof __OFFICIAL_BUILD__ === 'boolean'
  ? __OFFICIAL_BUILD__
  : devSwitches.testOfficialBuild === '1';

// Source and official builds share this identity. The source bundle ID is set in electron-builder.yml.
export const BUILD_IDENTITY = { appId: 'com.onlook.studio', productName: 'Onlook', dataFolder: 'Onlook Studio' } as const;
