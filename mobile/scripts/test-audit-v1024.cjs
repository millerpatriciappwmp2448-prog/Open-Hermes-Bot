const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = spec => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    throw new Error(`Unexpected require: ${spec}`);
  };
  const fn = vm.runInNewContext(`(function(require, module, exports){${transpiled}\n})`, {
    console, JSON, Promise, Set, Map, Array, Object, String, Number, Error, Boolean,
  });
  fn(req, mod, mod.exports);
  return mod.exports;
}

async function run() {
  // 1. homeTopBarStore normalization, toggle, reorder, persistence
  const kv = new Map();
  const topBar = loadTsModule(path.resolve(__dirname, '../src/homeTopBarStore.ts'), {
    react: { useEffect: () => {}, useSyncExternalStore: (_s, g) => g() },
    'react-native': { Platform: { OS: 'ios' } },
    'expo-secure-store': {
      getItemAsync: async k => (kv.has(k) ? kv.get(k) : null),
      setItemAsync: async (k, v) => { kv.set(k, v); },
    },
  });

  const def = topBar.getHomeTopBarConfig();
  assert.deepEqual([...def.order], ['hive', 'spaces', 'search', 'add']);
  assert.deepEqual([...topBar.visibleHomeTopActions(def)], ['hive', 'spaces', 'search', 'add']);

  // Hide search and move spaces up
  const moved = topBar.moveHomeTopAction(def, 'spaces', 'up');
  assert.deepEqual([...moved.order], ['spaces', 'hive', 'search', 'add']);
  const toggled = { ...moved, enabled: { ...moved.enabled, search: false } };
  await topBar.saveHomeTopBarConfig(toggled);
  assert.deepEqual([...topBar.visibleHomeTopActions(topBar.getHomeTopBarConfig())], ['spaces', 'hive', 'add']);
  assert.ok(kv.size === 1, 'homeTopBarStore must persist to SecureStore');

  // Invalid / partial saved payload normalizes cleanly
  const norm = topBar.normalizeHomeTopBarConfig({ order: ['add', 'bad'], enabled: { search: false } });
  assert.deepEqual([...norm.order], ['add', 'hive', 'spaces', 'search']);
  assert.equal(norm.enabled.search, false);
  assert.equal(norm.enabled.spaces, true);

  // 2. Metal shader MSL syntax safety (strict float2x2 column-vector constructor)
  const metalSrc = fs.readFileSync(
    path.resolve(__dirname, '../modules/hermes-core/Sources/HermesNebulaMetalView.swift'),
    'utf8',
  );
  assert.match(metalSrc, /float2x2\(float2\(0\.80,\s*-0\.60\),\s*float2\(0\.60,\s*0\.80\)\)/);
  assert.doesNotMatch(metalSrc, /float2x2\(\s*0\.80\s*,/);

  // 3. AppearanceStore + ThemeBackdrop cover all 6 atmospheric themes including amber & aurora
  const appStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/appearanceStore.ts'), 'utf8');
  const backdropSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/ThemeBackdrop.tsx'), 'utf8');
  assert.match(appStoreSrc, /'amber'\s*\|\s*'aurora'/);
  assert.match(backdropSrc, /amber:\s*require\('\.\.\/\.\.\/assets\/themes\/amber\.jpg'\)/);
  assert.match(backdropSrc, /aurora:\s*require\('\.\.\/\.\.\/assets\/themes\/aurora\.jpg'\)/);

  // 4. BubbleStyleStore replaces minimal with sunset HD skin and migrates legacy 'minimal'
  const bubbleSrc = fs.readFileSync(path.resolve(__dirname, '../src/bubbleStyleStore.ts'), 'utf8');
  assert.match(bubbleSrc, /'sunset'/);
  assert.match(bubbleSrc, /raw === 'minimal'[\s\S]*return 'sunset'/);
  for (const f of ['user-light.jpg', 'user-dark.jpg', 'bot-light.jpg', 'bot-dark.jpg', 'charm-user.png', 'charm-bot.png']) {
    assert.ok(fs.existsSync(path.resolve(__dirname, '../assets/bubbles/sunset', f)), `Missing sunset asset ${f}`);
  }

  // 5. HiveRoomsModal astral emoji regex uses /u flag so no '?' surrogate corruption occurs
  const roomsSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/hive/HiveRoomsModal.tsx'), 'utf8');
  assert.match(roomsSrc, /\^\(\?:📋\|💬\)\\s\*\/u/);
  assert.doesNotMatch(roomsSrc, /\[📋💬\]/);

  // 6. SpringPressable uses single AnimatedPressable node + BubbleStyleScreen uses explicit 2-column flex rows
  const springSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/SpringPressable.tsx'), 'utf8');
  assert.match(springSrc, /Animated\.createAnimatedComponent\(Pressable\)/);
  assert.doesNotMatch(springSrc, /<Animated\.View/);
  const bubbleScreenSrc = fs.readFileSync(path.resolve(__dirname, '../src/screens/BubbleStyleScreen.tsx'), 'utf8');
  assert.match(bubbleScreenSrc, /gridRow:/);
  assert.doesNotMatch(bubbleScreenSrc, /width:\s*'48\.2%'/);

  // 7. VoiceCallModal & AppearanceScreen support 3 native scenes (nebula, fireworks, skywheel) & safe SkyWheel Metal shader
  const voiceStyleSrc = fs.readFileSync(path.resolve(__dirname, '../src/voiceStyleStore.ts'), 'utf8');
  assert.match(voiceStyleSrc, /'skywheel'/);
  const appearanceScreenSrc = fs.readFileSync(path.resolve(__dirname, '../src/screens/AppearanceScreen.tsx'), 'utf8');
  assert.match(appearanceScreenSrc, /styleId="skywheel"/);
  const skyWheelSrc = fs.readFileSync(
    path.resolve(__dirname, '../modules/hermes-core/Sources/HermesSkyWheelMetalView.swift'),
    'utf8',
  );
  assert.match(skyWheelSrc, /float2x2\(float2\(0\.80,\s*-0\.60\),\s*float2\(0\.60,\s*0\.80\)\)/);
  assert.doesNotMatch(skyWheelSrc, /float2x2\(\s*0\.80\s*,/);
  assert.match(skyWheelSrc, /didEnterBackgroundNotification/);
  assert.match(skyWheelSrc, /min\(0\.186,\s*u\.aspect \* 0\.405\)/);
  // Metal spec forbids smoothstep(edge0, edge1, x) with edge0 >= edge1
  for (const [name, src] of [['HermesNebulaMetalView', metalSrc], ['HermesSkyWheelMetalView', skyWheelSrc]]) {
    for (const m of src.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)) {
      assert.ok(Number(m[1]) < Number(m[2]), `${name} has invalid reversed smoothstep(${m[1]}, ${m[2]})`);
    }
  }
  assert.doesNotMatch(skyWheelSrc, /smoothstep\(\s*moonR\s*,/);
  const orbHostSrc = fs.readFileSync(
    path.resolve(__dirname, '../modules/hermes-pilot/Sources/HermesNebulaOrbExpoView.swift'),
    'utf8',
  );
  assert.match(orbHostSrc, /HermesSkyWheelMetalView/);
  assert.match(orbHostSrc, /skywheel/);
  const fwSrc = fs.readFileSync(
    path.resolve(__dirname, '../modules/hermes-core/Sources/HermesFireworksView.swift'),
    'utf8',
  );
  assert.match(fwSrc, /case crown, peony, willow, crackle, ring, palm, mine/);
  assert.match(fwSrc, /Shell\(\s*0\.35,\s*210,\s*0\.148,\s*200,\s*96,\s*1\.38,\s*\.ring/);
  assert.match(fwSrc, /drawWheel\(/);

  console.log('test-audit-v1024: all 7 regression groups passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
