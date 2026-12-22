import { Pressable, ScrollView, Switch, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Page } from '../components/Page';
import { GridIcon, HiveIcon, PlusIcon, SearchIcon } from '../components/Icons';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';
import { useHomeTopBar, type HomeTopActionId } from '../homeTopBarStore';

function actionMeta(id: HomeTopActionId) {
  switch (id) {
    case 'hive':
      return { label: t('蜂巢'), icon: HiveIcon };
    case 'spaces':
      return { label: t('空间中心'), icon: GridIcon };
    case 'search':
      return { label: t('搜索'), icon: SearchIcon };
    case 'add':
      return { label: t('新建智能体'), icon: PlusIcon };
  }
}

export function HomeTopBarScreen() {
  useTranslation();
  const { styles, C } = useStyles();
  const { config, visibleActions, toggleAction, moveAction, resetDefault } = useHomeTopBar();

  return (
    <Page title={t('顶栏快捷按钮')}>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Text style={styles.hint}>{t('开启或关闭主界面右上角的快捷入口，并用上下箭头调整显示顺序。')}</Text>

        {/* Live preview bar */}
        <View style={styles.previewCard} testID="home-topbar-preview">
          <Text style={styles.previewLabel}>{t('顶部顺序预览')}</Text>
          <View style={styles.previewIcons}>
            {visibleActions.length === 0 ? (
              <Text style={styles.previewEmpty}>{t('已全部隐藏')}</Text>
            ) : (
              visibleActions.map(id => {
                const { icon: IconComp, label } = actionMeta(id);
                return (
                  <View key={id} style={styles.previewPill}>
                    <IconComp size={15} color={C.text} />
                    <Text style={styles.previewPillText}>{label}</Text>
                  </View>
                );
              })
            )}
          </View>
        </View>

        <View style={styles.card}>
          {config.order.map((id, idx) => {
            const { label, icon: IconComp } = actionMeta(id);
            const on = config.enabled[id] !== false;
            const isFirst = idx === 0;
            const isLast = idx === config.order.length - 1;
            return (
              <View key={id} testID={`topbar-row-${id}`} style={[styles.row, idx > 0 && styles.line]}>
                <View style={styles.iconWrap}>
                  <IconComp size={17} color={on ? C.text : C.text3} />
                </View>
                <Text style={[styles.name, !on && styles.nameMuted]}>{label}</Text>
                <View style={styles.orderBtns}>
                  <Pressable
                    testID={`topbar-up-${id}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('上移')}
                    disabled={isFirst}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      void moveAction(id, 'up');
                    }}
                    style={({ pressed }) => [styles.orderBtn, isFirst && styles.disabled, pressed && styles.pressed]}
                  >
                    <Text style={styles.orderBtnText}>↑</Text>
                  </Pressable>
                  <Pressable
                    testID={`topbar-down-${id}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('下移')}
                    disabled={isLast}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      void moveAction(id, 'down');
                    }}
                    style={({ pressed }) => [styles.orderBtn, isLast && styles.disabled, pressed && styles.pressed]}
                  >
                    <Text style={styles.orderBtnText}>↓</Text>
                  </Pressable>
                </View>
                <Switch
                  testID={`topbar-switch-${id}`}
                  accessibilityLabel={label}
                  value={on}
                  onValueChange={val => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    void toggleAction(id, val);
                  }}
                  trackColor={{ false: C.field2, true: C.green }}
                  ios_backgroundColor={C.field2}
                />
              </View>
            );
          })}
        </View>

        <Pressable
          testID="topbar-reset-btn"
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            void resetDefault();
          }}
          style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
        >
          <Text style={styles.resetText}>{t('恢复默认顺序')}</Text>
        </Pressable>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, atmosphere }) => ({
  body: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 36, gap: 14 },
  hint: { color: C.text2, fontSize: 13, lineHeight: 19, paddingHorizontal: 2 },
  previewCard: {
    borderRadius: 18,
    padding: 14,
    gap: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  previewLabel: { color: C.text2, fontSize: 12, fontWeight: '600' },
  previewIcons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  previewEmpty: { color: C.text3, fontSize: 12.5 },
  previewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  previewPillText: { color: C.text, fontSize: 12, fontWeight: '600' },
  card: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { flex: 1, color: C.text, fontSize: 14.5, fontWeight: '600' },
  nameMuted: { color: C.text3 },
  orderBtns: { flexDirection: 'row', gap: 6, marginRight: 4 },
  orderBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderBtnText: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  disabled: { opacity: 0.28 },
  pressed: { opacity: 0.7 },
  resetBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  resetText: { color: C.blue, fontSize: 13.5, fontWeight: '600' },
}), false);
