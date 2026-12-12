// Exercise Expo's real plugin pipeline; ios/ is regenerated in CI.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const output = execFileSync(process.execPath, [
  require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json',
], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const root = path.resolve(__dirname, '..');
const config = JSON.parse(output);
const properties = config._internal.modResults.ios.podfileProperties;
assert.equal(properties['ios.buildReactNativeFromSource'], 'true',
  'RN and its third-party dependencies must be compiled for iOS 17');
assert.equal(properties.EXPO_USE_PRECOMPILED_MODULES, 'false',
  'Expo modules must use the same source-built React Native');
assert.equal(properties['ios.deploymentTarget'], '17.0');
const linked = execFileSync(process.execPath, [
  require.resolve('expo-modules-autolinking/bin/expo-modules-autolinking'), 'resolve', '--platform', 'apple', '--json',
], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const linkedModules = JSON.parse(linked);
assert(linkedModules.modules.some(module => module.packageName === '@hermes-bot/hermes-core' && Array.isArray(module.pods) && module.pods.some(pod => pod.podName === 'HermesCore')),
  'The shared HermesCore Swift framework must be autolinked into the iOS target');
assert(linkedModules.modules.some(module => module.packageName === '@hermes-bot/hermes-cue' && module.modules.some(entry => entry.class === 'HermesCueModule')),
  'The direct Cue account adapter must be autolinked into the iOS target');
assert(linkedModules.modules.some(module => module.packageName === '@hermes-bot/hermes-muse' && module.modules.some(entry => entry.class === 'HermesMuseModule')),
  'The direct Muse account adapter must be autolinked into the iOS target');
console.log('PASS: Expo generates iOS 17 source-build properties');
