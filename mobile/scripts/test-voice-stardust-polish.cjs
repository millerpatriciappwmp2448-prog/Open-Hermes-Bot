const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const voiceModal = read('src/components/VoiceCallModal.tsx');
assert.ok(!voiceModal.includes('冰岛极光'), 'VoiceCallModal must not offer the old polar aurora scene');
assert.ok(!voiceModal.includes('aurora.jpg'), 'VoiceCallModal must not paint a static aurora.jpg behind the call');
assert.ok(voiceModal.includes("label: t('星尘声环')"), 'VoiceCallModal scene switcher should label stardust ring');
assert.ok(voiceModal.includes('hubX={hubLayout.x}') && voiceModal.includes('avatarRadius={hubLayout.r}'),
  'VoiceCallModal should anchor native shaders to the measured avatar hub');

const appearance = read('src/screens/AppearanceScreen.tsx');
assert.ok(!appearance.includes('冰岛极光'), 'AppearanceScreen must not label nebula as polar aurora');
assert.ok(!appearance.includes('aurora.jpg'), 'AppearanceScreen voice preview must not use aurora.jpg');
assert.ok(appearance.includes('styleId="skywheel"') && appearance.includes('styleId="nebula"'));

const nebulaMetal = read('modules/hermes-core/Sources/HermesNebulaMetalView.swift');
assert.ok(nebulaMetal.includes('hermesNebulaParticleVertex') && nebulaMetal.includes('grainCount = 9000'));
assert.ok(!nebulaMetal.includes('冰岛极光'));
assert.ok(!/\bpow\(\s*\(?\s*qx\s*-\s*0\.55/.test(nebulaMetal), 'Metal pow must not receive a negative base');

const skyMetal = read('modules/hermes-core/Sources/HermesSkyWheelMetalView.swift');
assert.ok(skyMetal.includes('setHubLayout'));

const expoView = read('modules/hermes-pilot/Sources/HermesNebulaOrbExpoView.swift');
assert.ok(expoView.includes('setHubX') && expoView.includes('setAvatarRadius'));
const pilotModule = read('modules/hermes-pilot/Sources/HermesPilotModule.swift');
for (const prop of ['Prop("hubX")', 'Prop("hubY")', 'Prop("avatarRadius")']) {
  assert.ok(pilotModule.includes(prop), `Missing module prop ${prop}`);
}

const bubbleStore = read('src/bubbleStyleStore.ts');
assert.ok(bubbleStore.includes('sheenColor'), 'Bubble surfaces should define their sheen color');
assert.ok(!bubbleStore.includes('reserveTop: 15'), 'Bubble charms should not force an extra 15pt top reserve');

const groupSheet = read('src/screens/NewAgentSheet.tsx');
assert.ok(groupSheet.includes('testID="group-create-muse-interconnect-btn"'));
assert.ok(groupSheet.includes("useState<MuseTrustPreset>('collaborator')"));

console.log('PASS: stardust voice scene, hub-locked orrery, polished bubbles and Muse group interconnect');
