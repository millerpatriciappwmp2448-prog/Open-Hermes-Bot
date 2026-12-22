import type { ComponentType, ReactNode } from 'react';
import { Pressable, ScrollView, Text, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { t, useTranslation } from '../../i18n';
import { themedStyles } from '../../theme';
import { CloseIcon, RefreshIcon } from '../Icons';
import { Sheet } from '../Sheet';
import { WorkspaceQuotaBar } from './WorkspacePrimitives';

export interface WorkspaceHeroProps {
  avatar: ReactNode;
  title: string;
  badge?: ReactNode;
  subtitle: string;
  quotaPercent?: number | null;
  showQuotaPercent?: boolean;
  quotaTintColor?: string;
  onRefresh?: () => void;
  refreshTestID?: string;
  onClose: () => void;
  footer?: ReactNode;
}

export function WorkspaceSheetShell({
  visible,
  onClose,
  height = '90%',
  avoidKeyboard = false,
  testID,
  containerStyle,
  hero,
  header,
  topAccessory,
  navigation,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  height?: DimensionValue;
  avoidKeyboard?: boolean;
  testID?: string;
  containerStyle?: StyleProp<ViewStyle>;
  hero?: WorkspaceHeroProps;
  header?: ReactNode;
  topAccessory?: ReactNode;
  navigation?: ReactNode;
  children: ReactNode;
}) {
  const { styles, C, INK } = useStyles();
  useTranslation();

  return (
    <Sheet visible={visible} onClose={onClose} height={height} avoidKeyboard={avoidKeyboard}>
      <View testID={testID} style={[styles.container, containerStyle]}>
        {header ?? (hero ? (
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              {hero.avatar}
              <View style={styles.heroCopy}>
                <View style={styles.heroTitleRow}>
                  <Text numberOfLines={1} style={styles.heroName}>{hero.title}</Text>
                  {hero.badge}
                </View>
                <Text numberOfLines={1} style={styles.heroMeta}>{hero.subtitle}</Text>
                {hero.quotaPercent != null && hero.showQuotaPercent ? (
                  <View style={styles.quotaWrap}>
                    <WorkspaceQuotaBar
                      percent={hero.quotaPercent}
                      showPercent
                      tintColor={hero.quotaTintColor}
                    />
                  </View>
                ) : null}
              </View>
              <View style={styles.heroActions}>
                {hero.onRefresh ? (
                  <Pressable
                    testID={hero.refreshTestID}
                    accessibilityRole="button"
                    accessibilityLabel={t('刷新')}
                    onPress={hero.onRefresh}
                    style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
                  >
                    <RefreshIcon size={14} color={C.text} />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('关闭')}
                  onPress={hero.onClose}
                  style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
                >
                  <CloseIcon size={13} color={INK.quiet} />
                </Pressable>
              </View>
            </View>
            {hero.quotaPercent != null && !hero.showQuotaPercent ? (
              <WorkspaceQuotaBar
                percent={hero.quotaPercent}
                showPercent={false}
                tintColor={hero.quotaTintColor}
              />
            ) : null}
            {hero.footer}
          </View>
        ) : null)}
        {topAccessory}
        {navigation}
        {children}
      </View>
    </Sheet>
  );
}

export interface WorkspaceTabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  accent?: string;
}

export function WorkspaceTabStrip<T extends string>({
  tabs,
  activeTab,
  onSelect,
  testIDPrefix,
}: {
  tabs: WorkspaceTabItem<T>[];
  activeTab: T;
  onSelect: (id: T) => void;
  testIDPrefix: string;
}) {
  const { styles, C } = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.tabStrip}
      contentContainerStyle={styles.tabStripContent}
    >
      {tabs.map(item => {
        const active = item.id === activeTab;
        const accent = item.accent || C.blue;
        return (
          <Pressable
            key={item.id}
            testID={`${testIDPrefix}-${item.id}`}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.id)}
            style={({ pressed }) => [
              styles.tabPill,
              active && { backgroundColor: accent, borderColor: accent },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>
              {item.label}{item.count ? ` · ${item.count}` : ''}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export interface WorkspaceNavGridItem<T extends string> {
  id: T;
  label: string;
  icon: ComponentType<{ size?: number; color?: string }>;
  accent: string;
  count?: number;
  alert?: boolean;
}

export function WorkspaceNavGrid<T extends string>({
  items,
  activeId,
  onSelect,
  gridTestID,
  testIDPrefix,
  layout = 'grid',
}: {
  items: WorkspaceNavGridItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  gridTestID?: string;
  testIDPrefix: string;
  layout?: 'grid' | 'rail';
}) {
  const { styles, INK } = useStyles();
  if (layout === 'rail') {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        testID={gridTestID}
        style={styles.navRail}
        contentContainerStyle={styles.navRailContent}
      >
        {items.map(item => {
          const active = item.id === activeId;
          const IconComponent = item.icon;
          const iconColor = active ? INK.onPaper : item.accent;
          const hasAlertBadge = Boolean(item.alert && !active);
          return (
            <Pressable
              key={item.id}
              testID={`${testIDPrefix}-${item.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect(item.id)}
              style={({ pressed }) => [
                styles.navRailPill,
                active && styles.navTileActive,
                hasAlertBadge && styles.navTileAlert,
                pressed && styles.pressed,
              ]}
            >
              <IconComponent size={13} color={iconColor} />
              <Text style={[styles.navTileLabel, active && styles.navTileLabelActive]} numberOfLines={1}>
                {item.label}
              </Text>
              {item.count ? (
                <View
                  style={[
                    styles.navTileBadge,
                    active && styles.navTileBadgeActive,
                    hasAlertBadge && styles.navTileBadgeAlert,
                  ]}
                >
                  <Text
                    style={[
                      styles.navTileBadgeText,
                      active && styles.navTileBadgeTextActive,
                      hasAlertBadge && styles.navTileBadgeTextAlert,
                    ]}
                  >
                    {item.count > 99 ? '99+' : item.count}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    );
  }
  return (
    <View style={styles.navGrid} testID={gridTestID}>
      {items.map(item => {
        const active = item.id === activeId;
        const IconComponent = item.icon;
        const iconColor = active ? INK.onPaper : item.accent;
        const hasAlertBadge = Boolean(item.alert && !active);
        return (
          <Pressable
            key={item.id}
            testID={`${testIDPrefix}-${item.id}`}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.id)}
            style={({ pressed }) => [
              styles.navTile,
              active && styles.navTileActive,
              hasAlertBadge && styles.navTileAlert,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.navTileTop}>
              <View
                style={[
                  styles.navTileIconWrap,
                  { backgroundColor: active ? 'rgba(255,255,255,0.18)' : `${item.accent}18` },
                ]}
              >
                <IconComponent size={14} color={iconColor} />
              </View>
              {item.count ? (
                <View
                  style={[
                    styles.navTileBadge,
                    active && styles.navTileBadgeActive,
                    hasAlertBadge && styles.navTileBadgeAlert,
                  ]}
                >
                  <Text
                    style={[
                      styles.navTileBadgeText,
                      active && styles.navTileBadgeTextActive,
                      hasAlertBadge && styles.navTileBadgeTextAlert,
                    ]}
                  >
                    {item.count > 99 ? '99+' : item.count}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.navTileLabel, active && styles.navTileLabelActive]} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  container: { paddingHorizontal: T.space.xxl, paddingTop: T.space.xs, paddingBottom: T.space.md, gap: T.space.lg },
  heroCard: {
    padding: T.space.xl,
    borderRadius: T.radius.sheetCard,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.lg,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: T.space.lg },
  heroCopy: { flex: 1, minWidth: 0, gap: 3 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: T.space.sm },
  heroName: { color: C.text, fontSize: T.type.title, fontWeight: '700', flexShrink: 1 },
  heroMeta: { color: INK.quiet, fontSize: T.type.caption },
  quotaWrap: { marginTop: 1 },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: T.space.sm, flexShrink: 0 },
  circleBtn: {
    width: 31,
    height: 31,
    borderRadius: 16,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabStrip: { flexGrow: 0 },
  tabStripContent: { gap: T.space.sm, paddingHorizontal: T.space.xxs },
  tabPill: {
    paddingHorizontal: T.space.xl,
    paddingVertical: 6.5,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tabText: { color: INK.quiet, fontSize: T.type.bodySm, fontWeight: '600' },
  tabTextActive: { color: '#ffffff', fontWeight: '700' },
  navGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: T.space.sm,
  },
  navRail: { flexGrow: 0 },
  navRailContent: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 1, paddingHorizontal: 1 },
  navRailPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: T.radius.pill,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.035,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 1 },
  },
  navTile: {
    width: '23.3%',
    flexGrow: 1,
    minWidth: 70,
    paddingHorizontal: 9,
    paddingVertical: 8.5,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.xs,
    shadowColor: '#0f172a',
    shadowOpacity: 0.035,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  navTileActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
    shadowColor: '#0f172a',
    shadowOpacity: 0.1,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 3 },
  },
  navTileAlert: {
    borderColor: '#f59e0b66',
    backgroundColor: '#f59e0b0a',
  },
  navTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navTileIconWrap: {
    width: 26,
    height: 26,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTileBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
  },
  navTileBadgeActive: {
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  navTileBadgeAlert: {
    backgroundColor: `${T.accent.amber}24`,
  },
  navTileBadgeText: { color: INK.quiet, fontSize: T.type.micro, fontWeight: '700', fontVariant: ['tabular-nums'] },
  navTileBadgeTextActive: { color: INK.onPaper },
  navTileBadgeTextAlert: { color: '#d97706' },
  navTileLabel: { color: C.text, fontSize: T.type.caption, fontWeight: '600' },
  navTileLabelActive: { color: INK.onPaper, fontWeight: '700' },
  pressed: { opacity: T.motion.pressOpacity, transform: [{ scale: 0.96 }] },
}));
