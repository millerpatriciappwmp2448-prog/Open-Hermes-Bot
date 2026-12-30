const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const ts = require('typescript');
const babel = require('@babel/core');
const React = require('react');

// Keep React hooks and app components real; only replace native/Expo bindings.
const compile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  },
}).outputText, filename);
require.extensions['.ts'] = compile;
require.extensions['.tsx'] = compile;
global.IS_REACT_ACT_ENVIRONMENT = true;

const keyboardEvents = new EventEmitter();
class NativeEventEmitter {
  addListener(event, listener) {
    keyboardEvents.on(event, listener);
    return { remove: () => keyboardEvents.off(event, listener) };
  }
  removeAllListeners(event) { keyboardEvents.removeAllListeners(event); }
}

// Load the installed RN implementation so receiver-sensitive methods behave
// exactly as they do on a phone, rather than using RN Web's Keyboard facade.
const keyboardFile = require.resolve('react-native/Libraries/Components/Keyboard/Keyboard');
const keyboardCode = babel.transformSync(fs.readFileSync(keyboardFile, 'utf8'), {
  filename: keyboardFile,
  configFile: false,
  babelrc: false,
  plugins: [
    'babel-plugin-syntax-hermes-parser',
    '@babel/plugin-transform-flow-strip-types',
    '@babel/plugin-transform-modules-commonjs',
  ],
}).code;
const keyboardModule = { exports: {} };
new Function('require', 'module', 'exports', keyboardCode)((name) => {
  if (name.endsWith('/NativeEventEmitter')) return NativeEventEmitter;
  if (name.endsWith('/Platform')) return { OS: 'ios' };
  if (name.endsWith('/NativeKeyboardObserver')) return {};
  if (name.endsWith('/dismissKeyboard')) return () => {};
  if (name.endsWith('/LayoutAnimation')) return { configureNext() {}, Types: {} };
  throw new Error(`Unexpected Keyboard dependency: ${name}`);
}, keyboardModule, keyboardModule.exports);
const Keyboard = keyboardModule.exports.default;

const frames = new Map();
let frameId = 0;
global.requestAnimationFrame = (callback) => { frames.set(++frameId, callback); return frameId; };
global.cancelAnimationFrame = (id) => frames.delete(id);
// React Native aliases window to globalThis, without DOM event methods.
global.window = globalThis;

class Value {
  constructor(value) { this.value = value; }
  setValue(value) { this.value = value; }
  interpolate({ outputRange }) { return outputRange[0]; }
  stopAnimation() {}
}
const animation = () => ({ start: (done) => done?.({ finished: true }), stop() {} });
const appStateEvents = new EventEmitter();
const alerts = [];
let settingsOpened = 0;
function TestModal({ children, ...props }) {
  const wasVisible = React.useRef(false);
  const onDismiss = React.useRef(props.onDismiss);
  onDismiss.current = props.onDismiss;
  React.useEffect(() => {
    if (props.visible) wasVisible.current = true;
    else if (wasVisible.current) {
      wasVisible.current = false;
      onDismiss.current?.();
    }
  }, [props.visible]);
  return React.createElement('Modal', props, props.visible ? children : null);
}
const native = {
  Keyboard,
  Platform: { OS: 'ios', select: (choices) => choices[native.Platform.OS] ?? choices.default },
  StyleSheet: { create: (styles) => styles, absoluteFill: { position: 'absolute', inset: 0 } },
  useWindowDimensions: () => ({ width: 393, height: 852 }),
  AppState: {
    currentState: 'active',
    addEventListener(event, listener) {
      appStateEvents.on(event, listener);
      return { remove: () => appStateEvents.off(event, listener) };
    },
  },
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove() {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove() {} }),
  },
  Alert: { alert(...args) { alerts.push(args); } },
  Share: { share: async () => ({ action: 'dismissedAction' }) },
  Linking: { openSettings: async () => { settingsOpened++; }, openURL: async () => true, canOpenURL: async () => true },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Easing: { quad: (x) => x * x, in: (fn) => fn, out: (fn) => fn },
  Animated: {
    Value, View: 'Animated.View', Text: 'Animated.Text',
    createAnimatedComponent: (component) => component,
    timing: animation, spring: animation, parallel: animation, sequence: animation,
    loop: () => ({ start() {}, stop() {} }),
  },
  Modal: TestModal,
};
for (const name of ['View', 'Text', 'TextInput', 'ScrollView', 'Pressable', 'KeyboardAvoidingView', 'ActivityIndicator', 'Switch', 'Image']) {
  native[name] = name;
}

const navigation = { navigate() {}, goBack() {}, setParams() {} };
let focused = true;
const savedPreferences = new Map();
const savedFiles = new Map();
const notificationCalls = { presented: [], permissionRequests: 0 };
const speechCalls = { spoken: [], stops: 0 };
const speechNative = {
  maxSpeechInputLength: 4000,
  speak: (text, options) => { speechCalls.spoken.push({ text, options }); },
  stop: async () => { speechCalls.stops++; },
};
// A fake of expo-speech-recognition's native module: tests drive its events.
const dictationNative = new EventEmitter();
function resetDictation() {
  dictationNative.removeAllListeners();
  Object.assign(dictationNative, {
    available: true,
    permission: { granted: true, canAskAgain: true },
    requestResult: { granted: true, canAskAgain: true },
    starts: [], stops: 0, aborts: 0, permissionRequests: 0,
  });
}
resetDictation();
Object.assign(dictationNative, {
  isRecognitionAvailable() { return dictationNative.available; },
  async getPermissionsAsync() { return dictationNative.permission; },
  async requestPermissionsAsync() {
    dictationNative.permissionRequests++;
    return dictationNative.requestResult;
  },
  addListener(event, listener) {
    dictationNative.on(event, listener);
    return { remove: () => dictationNative.off(event, listener) };
  },
  start(opts) { dictationNative.starts.push({ opts, stopsAtStart: speechCalls.stops }); },
  stop() { dictationNative.stops++; },
  abort() {
    dictationNative.aborts++;
    dictationNative.emit('error', { error: 'aborted' });
    dictationNative.emit('end', {});
  },
});
const notificationNative = {
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3, EPHEMERAL: 4 },
  AndroidImportance: { DEFAULT: 3 }, DEFAULT_ACTION_IDENTIFIER: 'default',
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: true, ios: { status: 2 } }),
  requestPermissionsAsync: async () => { notificationCalls.permissionRequests++; return { granted: true, ios: { status: 2 } }; },
  setNotificationChannelAsync: async () => {},
  scheduleNotificationAsync: async value => { notificationCalls.presented.push(value); return value.identifier; },
  setNotificationHandler(value) { notificationCalls.handler = value; },
  addNotificationResponseReceivedListener(fn) { notificationCalls.listener = fn; return { remove() { delete notificationCalls.listener; } }; },
  getLastNotificationResponse: () => null,
  clearLastNotificationResponseAsync: async () => {},
};
const modules = {
  'expo-modules-core': {
    EventEmitter: class {
      addListener() { return { remove() {} }; }
    },
    requireNativeModule: () => new Proxy({}, { get: (target, prop) => (Object.prototype.hasOwnProperty.call(target, prop) ? target[prop] : async () => ({ status: 503, body: '{}' })) }),
    requireOptionalNativeModule: () => null,
    requireNativeViewManager: (_moduleName, viewName) => viewName || 'NativeView',
  },
  'expo-file-system': {
    Paths: { document: 'test-document-directory', cache: 'test-cache-directory' },
    Directory: class {
      constructor(...parts) { this.path = parts.join('/'); this.uri = `file:///${this.path}`; }
      get exists() { return false; }
      list() { return []; }
      create() {}
      delete() {}
    },
    File: class {
      constructor(directory, name) { this.path = `${directory}/${name}`; }
      get exists() { return savedFiles.has(this.path); }
      async text() { return savedFiles.get(this.path) ?? ''; }
      async write(value) { savedFiles.set(this.path, value); }
      async move(destination, options = {}) {
        if (!options.overwrite && savedFiles.has(destination.path)) throw new Error('File already exists');
        if (savedFiles.has(this.path)) savedFiles.set(destination.path, savedFiles.get(this.path));
        savedFiles.delete(this.path);
      }
    },
  },
  'react-native': native,
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) },
  '@react-navigation/native': { useIsFocused: () => focused, useNavigation: () => navigation },
  'react-native-svg': {
    __esModule: true, default: 'Svg',
    ...Object.fromEntries(['Svg', 'Circle', 'Defs', 'G', 'Line', 'LinearGradient', 'Mask', 'Path', 'Polygon', 'Polyline', 'RadialGradient', 'Rect', 'Stop', 'SvgUri', 'SvgXml'].map((name) => [name, name])),
  },
  'expo-secure-store': {
    getItemAsync: async (key) => savedPreferences.get(key) ?? null,
    setItemAsync: async (key, value) => { savedPreferences.set(key, value); },
    deleteItemAsync: async (key) => { savedPreferences.delete(key); },
  },
  'expo-haptics': { selectionAsync: async () => {} },
  'expo-clipboard': { setStringAsync: async () => {} },
  'expo-image-picker': { MediaTypeOptions: { Images: 'images' } },
  'expo-document-picker': {},
  'expo-notifications': notificationNative,
  'expo-speech': speechNative,
  'expo-speech-recognition': { ExpoSpeechRecognitionModule: dictationNative },
  'react-native-webview': { __esModule: true, default: 'WebView', WebView: 'WebView' },
};
let store;
const originalLoad = Module._load;
const storeFile = path.resolve(__dirname, '../../src/store.tsx');
Module._load = function (request, parent, isMain) {
  if (typeof request === 'string' && /\.(?:png|jpe?g|webp|gif)$/i.test(request)) {
    return { uri: `mock-asset://${request}` };
  }
  if (Object.hasOwn(modules, request)) return modules[request];
  if (request === '../store' && Module._resolveFilename(request, parent) === storeFile) {
    return { useStore: () => store };
  }
  return originalLoad.call(this, request, parent, isMain);
};

module.exports = {
  native, keyboardEvents, navigation, savedPreferences, savedFiles, notificationNative, notificationCalls,
  speechNative, speechCalls, appStateEvents, alerts, dictationNative, resetDictation,
  settingsCalls: () => settingsOpened,
  getStore: () => store,
  setFocused: (value) => { focused = value; },
  setStore: (value) => { store = value; },
  pendingFrames: () => frames.size,
  flushFrames() {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(0));
  },
  createNodeMock: () => ({
    measureInWindow: (callback) => callback(20, 300, 350, 44),
    scrollToEnd() {}, scrollTo() {}, blur() {}, focus() {},
  }),
};
