const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { act, create } = require('react-test-renderer');

require('./helpers/native-screen-harness.cjs');

const {
  SPACE,
  RADIUS,
  TYPE,
  MOTION,
  ACCENTS,
  SHADOWS,
  TOKENS,
  palettes,
} = require('../src/theme.ts');

const {
  WorkspaceSheetShell,
  WorkspaceTabStrip,
  WorkspaceNavGrid,
  WorkspaceErrorBanner,
  WorkspaceLoadingRow,
  WorkspaceEmptyState,
  WorkspaceQuotaBar,
  WorkspaceStatusBadge,
  WorkspaceActionPill,
  WorkspaceKeyValueCard,
} = require('../src/components/workspace/index.ts');

// 1. Unified Design Tokens & Theme Palettes
assert.equal(SPACE.xxl, 16);
assert.equal(RADIUS.sheet, 30);
assert.equal(RADIUS.pill, 99);
assert.equal(TYPE.body, 13);
assert.equal(MOTION.sheetIn, 260);
assert.equal(ACCENTS.blue, '#2563eb');
assert.equal(SHADOWS.sheet.shadowRadius, 24);
assert.strictEqual(TOKENS.space, SPACE);
assert.strictEqual(TOKENS.radius, RADIUS);
assert.strictEqual(TOKENS.type, TYPE);
assert.strictEqual(TOKENS.motion, MOTION);
assert.strictEqual(TOKENS.accent, ACCENTS);
assert.strictEqual(TOKENS.shadow, SHADOWS);

assert.strictEqual(palettes.dark.T, TOKENS);
assert.strictEqual(palettes.light.T, TOKENS);
assert.strictEqual(palettes.ivory.T, TOKENS);

async function runComponentChecks() {
  // 2. WorkspaceSheetShell (hero refresh & close)
  let refreshed = 0;
  let closed = 0;
  const onCloseHero = () => { closed += 1; };
  let shellTree;
  await act(async () => {
    shellTree = create(
      React.createElement(
        WorkspaceSheetShell,
        {
          visible: true,
          onClose: onCloseHero,
          testID: 'ws-shell-root',
          hero: {
            avatar: React.createElement('View', { testID: 'ws-avatar' }),
            title: 'Cue Agent',
            subtitle: 'user@cue.im · running',
            badge: React.createElement(WorkspaceStatusBadge, { label: 'Online', online: true, dot: true }),
            quotaPercent: 64,
            showQuotaPercent: true,
            onRefresh: () => { refreshed += 1; },
            refreshTestID: 'ws-refresh-btn',
            onClose: onCloseHero,
            footer: React.createElement(WorkspaceActionPill, {
              testID: 'ws-pill-btn',
              primary: true,
              label: 'Call',
              onPress: () => {},
            }),
          },
          navigation: React.createElement(WorkspaceTabStrip, {
            tabs: [
              { id: 'files', label: 'Files', count: 3, accent: ACCENTS.blue },
              { id: 'tasks', label: 'Tasks', accent: ACCENTS.orange },
            ],
            activeTab: 'files',
            onSelect: () => {},
            testIDPrefix: 'ws-strip',
          }),
        },
        React.createElement(WorkspaceLoadingRow, { label: 'Loading...', testID: 'ws-loading' }),
      ),
    );
  });

  try {
    assert.ok(shellTree.root.findByProps({ testID: 'ws-shell-root' }));
    assert.ok(shellTree.root.findByProps({ testID: 'ws-avatar' }));
    assert.ok(shellTree.root.findByProps({ testID: 'ws-pill-btn' }));
    assert.ok(shellTree.root.findByProps({ testID: 'ws-loading' }));
    const stripFiles = shellTree.root.findByProps({ testID: 'ws-strip-files' });
    assert.deepEqual(stripFiles.props.accessibilityState, { selected: true });

    await act(async () => {
      shellTree.root.findByProps({ testID: 'ws-refresh-btn' }).props.onPress();
    });
    assert.equal(refreshed, 1);

    const closeBtn = shellTree.root.findAllByProps({ accessibilityRole: 'button', onPress: onCloseHero })[0];
    await act(async () => {
      closeBtn.props.onPress();
    });
    assert.equal(closed, 1);
  } finally {
    await act(async () => shellTree.unmount());
  }

  // 3. WorkspaceTabStrip + WorkspaceNavGrid selection callbacks
  let selectedTab = '';
  let selectedGrid = '';
  const DummyIcon = ({ size, color }) => React.createElement('View', { size, color });
  let navTree;
  await act(async () => {
    navTree = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(WorkspaceTabStrip, {
          tabs: [
            { id: 'one', label: 'One', count: 2 },
            { id: 'two', label: 'Two' },
          ],
          activeTab: 'one',
          onSelect: (id) => { selectedTab = id; },
          testIDPrefix: 'tab-test',
        }),
        React.createElement(WorkspaceNavGrid, {
          gridTestID: 'grid-test',
          testIDPrefix: 'grid-item',
          activeId: 'a',
          onSelect: (id) => { selectedGrid = id; },
          items: [
            { id: 'a', label: 'Artifacts', icon: DummyIcon, accent: ACCENTS.indigo, count: 5 },
            { id: 'b', label: 'Permissions', icon: DummyIcon, accent: ACCENTS.teal, count: 120, alert: true },
          ],
        }),
      ),
    );
  });
  try {
    assert.ok(navTree.root.findByProps({ testID: 'grid-test' }));
    await act(async () => {
      navTree.root.findByProps({ testID: 'tab-test-two' }).props.onPress();
      navTree.root.findByProps({ testID: 'grid-item-b' }).props.onPress();
    });
    assert.equal(selectedTab, 'two');
    assert.equal(selectedGrid, 'b');
  } finally {
    await act(async () => navTree.unmount());
  }

  // 4. Primitives: WorkspaceErrorBanner, WorkspaceEmptyState, WorkspaceQuotaBar, WorkspaceKeyValueCard
  let retried = 0;
  let pillTapped = 0;
  let primTree;
  await act(async () => {
    primTree = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(WorkspaceErrorBanner, {
          testID: 'err-banner',
          message: 'Network timeout',
          onRetry: () => { retried += 1; },
        }),
        React.createElement(WorkspaceEmptyState, {
          testID: 'empty-card',
          message: 'Nothing yet',
          icon: React.createElement(DummyIcon, { size: 18, color: ACCENTS.blue }),
          action: React.createElement(WorkspaceActionPill, {
            testID: 'empty-action',
            label: 'Refresh',
            onPress: () => { pillTapped += 1; },
          }),
        }),
        React.createElement(WorkspaceQuotaBar, { percent: 12, showPercent: true }),
        React.createElement(WorkspaceKeyValueCard, {
          title: 'Host',
          rows: [
            { label: 'State', value: 'Running', tone: 'success' },
            { label: 'ID', value: 'vm-01', mono: true },
          ],
        }),
      ),
    );
  });
  try {
    const alertNode = primTree.root.findByProps({ accessibilityRole: 'alert' });
    assert.equal(alertNode.props.children, 'Network timeout');
    const retryBtn = primTree.root.findByProps({ testID: 'err-banner' }).findByProps({ accessibilityRole: 'button' });
    await act(async () => {
      retryBtn.props.onPress();
      primTree.root.findByProps({ testID: 'empty-action' }).props.onPress();
    });
    assert.equal(retried, 1);
    assert.equal(pillTapped, 1);
    assert.ok(primTree.root.findByProps({ testID: 'empty-card' }));
  } finally {
    await act(async () => primTree.unmount());
  }

  // 5. Architectural adoption across CueWorkspaceSheet, MuseWorkspaceSheet, CodexDesktopSheet, Sheet
  const componentsDir = path.join(__dirname, '..', 'src', 'components');
  const cueSrc = fs.readFileSync(path.join(componentsDir, 'CueWorkspaceSheet.tsx'), 'utf8');
  const museSrc = fs.readFileSync(path.join(componentsDir, 'MuseWorkspaceSheet.tsx'), 'utf8');
  const codexSrc = fs.readFileSync(path.join(componentsDir, 'CodexDesktopSheet.tsx'), 'utf8');
  const sheetSrc = fs.readFileSync(path.join(componentsDir, 'Sheet.tsx'), 'utf8');

  assert.match(cueSrc, /WorkspaceSheetShell/);
  assert.match(cueSrc, /WorkspaceTabStrip/);
  assert.match(cueSrc, /WorkspaceErrorBanner/);

  assert.match(museSrc, /WorkspaceNavGrid/);
  assert.match(museSrc, /WorkspaceErrorBanner/);
  assert.match(museSrc, /WorkspaceQuotaBar/);
  assert.match(museSrc, /ACCENTS/);

  assert.match(codexSrc, /WorkspaceErrorBanner/);
  assert.match(codexSrc, /themedStyles\(\(\{\s*C,\s*INK,\s*T\s*\}\)/);

  assert.match(sheetSrc, /MOTION/);
  assert.match(sheetSrc, /RADIUS/);
  assert.match(sheetSrc, /SHADOWS/);
}

runComponentChecks()
  .then(() => {
    console.log('test-workspace-shell-framework: ok');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
