import { Image, Text, View, type ImageSourcePropType } from 'react-native';
import Svg, { Line, Path, Polygon } from 'react-native-svg';
import type { HivePermissionMode } from '../../codexSupervisor';
import { t } from '../../i18n';
import { BoltIcon, DoubleCheckIcon, PlanListIcon, ShieldIcon } from '../Icons';

const AGENT_ICON_SOURCES: Readonly<Record<string, ImageSourcePropType>> = {
  codex: require('../../../assets/agents/codex.png'),
  claude: require('../../../assets/agents/claude.png'),
  dsh: require('../../../assets/agents/dsh.png'),
  antigravity: require('../../../assets/agents/antigravity.png'),
};

/** True semantic status colors that stay crisp emerald/blue/amber/red even in Ivory theme. */
export function hiveStatusColors(scheme: 'light' | 'dark' = 'light') {
  return {
    online: scheme === 'dark' ? '#34d399' : '#22c55e',
    onlineSoft: scheme === 'dark' ? 'rgba(52,211,153,0.16)' : 'rgba(34,197,94,0.12)',
    onlineText: scheme === 'dark' ? '#4ade80' : '#15803d',
    busy: scheme === 'dark' ? '#60a5fa' : '#2563eb',
    busySoft: scheme === 'dark' ? 'rgba(96,165,250,0.18)' : 'rgba(37,99,235,0.12)',
    waiting: scheme === 'dark' ? '#fbbf24' : '#d97706',
    danger: scheme === 'dark' ? '#f87171' : '#dc2626',
  };
}

export const HIVE_PERMISSION_OPTIONS: Array<{
  id: HivePermissionMode;
  labelKey: string;
  descKey: string;
  badge: string;
}> = [
  { id: 'default', labelKey: '默认', descKey: '沿用该 Agent 的桌面端默认权限策略', badge: '🛡' },
  { id: 'autoEdit', labelKey: '自动编辑', descKey: '允许直接修改代码文件，执行高危命令前确认', badge: '✓✓' },
  { id: 'ask', labelKey: '每次询问', descKey: '每次改文件或执行命令都先征求确认', badge: '🛡' },
  { id: 'fullAuto', labelKey: '完全自动', descKey: '免审批连续执行修改与命令', badge: '⚡' },
  { id: 'plan', labelKey: '仅规划', descKey: '只分析代码与制定方案，不修改任何文件', badge: '☰' },
];

export function HivePermissionIcon({
  mode,
  size = 13,
  color,
}: {
  mode?: HivePermissionMode;
  size?: number;
  color?: string;
}) {
  if (mode === 'autoEdit') return <DoubleCheckIcon size={size} color={color} />;
  if (mode === 'fullAuto') return <BoltIcon size={size} color={color} />;
  if (mode === 'plan') return <PlanListIcon size={size} color={color} />;
  return <ShieldIcon size={size} color={color} />;
}

export function hivePermissionLabel(mode?: HivePermissionMode): string {
  const item = HIVE_PERMISSION_OPTIONS.find(opt => opt.id === mode) || HIVE_PERMISSION_OPTIONS[0];
  return t(item.labelKey);
}

export function hivePermissionBadge(mode?: HivePermissionMode): string {
  const item = HIVE_PERMISSION_OPTIONS.find(opt => opt.id === mode) || HIVE_PERMISSION_OPTIONS[0];
  return item.badge;
}

export function nextHivePermissionMode(mode?: HivePermissionMode): HivePermissionMode {
  const order: HivePermissionMode[] = ['default', 'autoEdit', 'ask', 'fullAuto', 'plan'];
  const idx = order.indexOf(mode || 'default');
  return order[(idx + 1) % order.length];
}

export function agentSubtitle(agentId: string): string {
  if (agentId === 'codex') return t('OpenAI 的编程 Agent');
  if (agentId === 'claude') return t('Anthropic 的编程 Agent');
  if (agentId === 'dsh') return t('DeepSeek 的编程 Agent');
  if (agentId === 'antigravity') return t('Google 的 AI 编程 Agent');
  return t('电脑端编程 Agent');
}

export function agentBrandPalette(agentId: string): { bg: string; fg: string; glyph: string } {
  if (agentId === 'codex') return { bg: '#5b6cf9', fg: '#ffffff', glyph: '›_' };
  if (agentId === 'dsh') return { bg: '#3b66f5', fg: '#ffffff', glyph: '◈' };
  if (agentId === 'claude') return { bg: '#d97757', fg: '#ffffff', glyph: '✳' };
  if (agentId === 'antigravity') return { bg: '#0ea5e9', fg: '#ffffff', glyph: '✦' };
  return { bg: '#6366f1', fg: '#ffffff', glyph: '●' };
}

export function AgentBrandBadge({ agentId, size = 22 }: { agentId: string; size?: number }) {
  const icon = AGENT_ICON_SOURCES[agentId];
  const radius = Math.round(size * 0.24);
  if (icon) {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Image
          source={icon}
          style={{ width: size, height: size, borderRadius: radius }}
          resizeMode="contain"
        />
      </View>
    );
  }
  const palette = agentBrandPalette(agentId);
  const fontSize = Math.max(9, Math.round(size * 0.44));
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.34),
        backgroundColor: palette.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: palette.fg, fontSize, fontWeight: '800', includeFontPadding: false }}>
        {palette.glyph}
      </Text>
    </View>
  );
}

/** DSH Go illustrated hexagon diagrams for "分工做" (fan-out) and "各想各的" (fan-in). */
export function HiveModeDiagram({
  mode,
  active,
  strokeColor,
}: {
  mode: 'collaborate' | 'each';
  active: boolean;
  strokeColor: string;
}) {
  const accent = active ? '#d98a1f' : '#c9a66b';
  const line = active ? '#d98a1f' : '#b8b8c0';
  const fillSoft = active ? '#f5b94240' : '#d9a44128';

  if (mode === 'collaborate') {
    return (
      <Svg width={94} height={46} viewBox="0 0 94 46" fill="none">
        {/* Fan-out arrows from 1 hex to 3 hexes */}
        <Line x1={26} y1={20} x2={58} y2={11} stroke={line} strokeWidth={1.6} strokeLinecap="round" />
        <Line x1={27} y1={23} x2={65} y2={23} stroke={line} strokeWidth={1.6} strokeLinecap="round" />
        <Line x1={26} y1={26} x2={58} y2={35} stroke={line} strokeWidth={1.6} strokeLinecap="round" />
        {/* Left main hexagon */}
        <Polygon points="16,10 26,16 26,28 16,34 6,28 6,16" stroke={strokeColor} strokeWidth={1.4} fill="#ffffff00" />
        <Path d="M8 27 L16 32 L24 27 Z" fill={accent} />
        {/* Right 3 worker hexagons */}
        <Polygon points="68,3 76,8 76,16 68,21 60,16 60,8" stroke={strokeColor} strokeWidth={1.2} fill={fillSoft} />
        <Path d="M62 15 L68 19.5 L74 15 Z" fill={accent} />
        <Polygon points="78,15 86,20 86,28 78,33 70,28 70,20" stroke={strokeColor} strokeWidth={1.2} fill={fillSoft} />
        <Path d="M72 27 L78 31.5 L84 27 Z" fill={accent} />
        <Polygon points="68,26 76,31 76,39 68,44 60,39 60,31" stroke={strokeColor} strokeWidth={1.2} fill={fillSoft} />
        <Path d="M62 38 L68 42.5 L74 38 Z" fill={accent} />
      </Svg>
    );
  }

  return (
    <Svg width={94} height={46} viewBox="0 0 94 46" fill="none">
      {/* Converging arrows from 3 hexes to 1 hex */}
      <Line x1={28} y1={12} x2={64} y2={20} stroke={line} strokeWidth={1.5} strokeLinecap="round" />
      <Line x1={38} y1={23} x2={64} y2={23} stroke={line} strokeWidth={1.5} strokeLinecap="round" />
      <Line x1={28} y1={35} x2={64} y2={26} stroke={line} strokeWidth={1.5} strokeLinecap="round" />
      {/* Left 3 hexagons */}
      <Polygon points="16,3 24,8 24,16 16,21 8,16 8,8" stroke={accent} strokeWidth={1.2} fill={fillSoft} />
      <Polygon points="28,15 36,20 36,28 28,33 20,28 20,20" stroke={accent} strokeWidth={1.2} fill={fillSoft} />
      <Polygon points="16,26 24,31 24,39 16,44 8,39 8,31" stroke={accent} strokeWidth={1.2} fill={fillSoft} />
      {/* Right synthesis hexagon */}
      <Polygon points="76,10 86,16 86,28 76,34 66,28 66,16" stroke={strokeColor} strokeWidth={1.4} fill="#ffffff00" />
    </Svg>
  );
}
