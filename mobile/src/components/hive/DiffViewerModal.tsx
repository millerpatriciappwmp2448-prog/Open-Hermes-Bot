import { useEffect, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import type { CodexFileChange } from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { BackIcon, CheckIcon, CopyIcon } from '../Icons';
import { ThemeBackdrop } from '../ThemeBackdrop';

const KIND_LABELS: Record<string, string> = {
  add: '新增',
  update: '修改',
  delete: '删除',
  rename: '重命名',
};

function baseName(filePath: string): string {
  const parts = (filePath || '').split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

export function DiffViewerModal({
  visible,
  changes,
  initialIndex = 0,
  onClose,
  onRevertFile,
}: {
  visible: boolean;
  changes: CodexFileChange[];
  initialIndex?: number;
  onClose: () => void;
  onRevertFile?: (filePath: string) => Promise<void>;
}) {
  const { styles, C, scheme } = useStyles();
  const insets = useSafeAreaInsets();
  const [activeIndex, setActiveIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [reverting, setReverting] = useState(false);

  useEffect(() => {
    if (visible) {
      setActiveIndex(Math.min(Math.max(0, initialIndex), Math.max(0, changes.length - 1)));
      setCopied(false);
    }
  }, [visible, initialIndex, changes.length]);

  const current = changes[activeIndex] || changes[0];
  const totalAdded = changes.reduce((sum, item) => sum + (item.added || 0), 0);
  const totalRemoved = changes.reduce((sum, item) => sum + (item.removed || 0), 0);
  const diffLines = current?.diff ? current.diff.replace(/\r\n/g, '\n').split('\n') : [];

  async function copyDiff() {
    if (!current) return;
    await Clipboard.setStringAsync(current.diff || current.path);
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  function confirmRevert() {
    if (!current || !onRevertFile || reverting) return;
    Alert.alert(
      t('回退此文件'),
      t('确定要将 {0} 恢复到 Git 上次提交状态吗？未提交改动将丢失。', { '0': baseName(current.path) }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('确认回退'),
          style: 'destructive',
          onPress: () => {
            setReverting(true);
            void onRevertFile(current.path)
              .then(() => {
                void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                Alert.alert(t('已回退'), t('文件已恢复为 Git 最新提交版本。'));
              })
              .catch(err => {
                Alert.alert(t('回退失败'), err instanceof Error ? err.message : t('无法回退此文件。'));
              })
              .finally(() => setReverting(false));
          },
        },
      ],
    );
  }

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 6) }]}>
        <ThemeBackdrop />
        <View style={styles.header}>
          <Pressable
            testID="diff-viewer-back-btn"
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>{t('文件改动')}</Text>
            <View style={styles.totalBadge}>
              <Text style={styles.totalCount}>{changes.length}</Text>
              {totalAdded > 0 ? <Text style={styles.added}>+{totalAdded}</Text> : null}
              {totalRemoved > 0 ? <Text style={styles.removed}>-{totalRemoved}</Text> : null}
            </View>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {changes.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabs}
            style={styles.tabsBar}
          >
            {changes.map((file, idx) => {
              const selected = idx === activeIndex;
              return (
                <Pressable
                  key={`${file.path}:${idx}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setActiveIndex(idx);
                    setCopied(false);
                  }}
                  style={[styles.tab, selected && styles.tabActive]}
                >
                  <Text style={[styles.tabName, selected && styles.tabNameActive]} numberOfLines={1}>
                    {baseName(file.path)}
                  </Text>
                  {file.added > 0 ? <Text style={styles.tabAdd}>+{file.added}</Text> : null}
                  {file.removed > 0 ? <Text style={styles.tabDel}>-{file.removed}</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {current ? (
          <>
            <View style={styles.pathBar}>
              <View style={styles.pathMeta}>
                <View style={styles.kindChip}>
                  <Text style={styles.kindText}>{t(KIND_LABELS[current.kind] || '修改')}</Text>
                </View>
                <Text style={styles.fullPath} numberOfLines={2} selectable>
                  {current.path}
                </Text>
              </View>
              <View style={styles.pathActions}>
                {onRevertFile ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={reverting}
                    onPress={confirmRevert}
                    style={({ pressed }) => [styles.revertBtn, pressed && styles.pressed, reverting && { opacity: 0.5 }]}
                  >
                    <Text style={styles.revertText}>{reverting ? t('回退中…') : t('回退此文件')}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void copyDiff()}
                  style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
                >
                  {copied ? <CheckIcon size={13} color={C.green} /> : <CopyIcon size={13} color={C.text2} />}
                  <Text style={[styles.copyText, copied && { color: C.green }]}>
                    {copied ? t('已复制') : t('复制')}
                  </Text>
                </Pressable>
              </View>
            </View>

            <ScrollView style={styles.diffScroll} contentContainerStyle={styles.diffContent}>
              {diffLines.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.diffBlock}>
                    {diffLines.map((line, lineIndex) => {
                      const isAdd = line.startsWith('+') && !line.startsWith('+++');
                      const isDel = line.startsWith('-') && !line.startsWith('---');
                      const isHunk = line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---');
                      const rowBg = isAdd
                        ? (scheme === 'dark' ? 'rgba(62,207,142,0.16)' : 'rgba(21,128,61,0.10)')
                        : isDel
                          ? (scheme === 'dark' ? 'rgba(255,95,87,0.16)' : 'rgba(217,45,32,0.10)')
                          : isHunk
                            ? (scheme === 'dark' ? 'rgba(36,150,232,0.12)' : 'rgba(29,108,224,0.08)')
                            : 'transparent';
                      const textColor = isAdd ? C.green : isDel ? C.red : isHunk ? C.blue : C.text;
                      return (
                        <View key={lineIndex} style={[styles.diffLineRow, { backgroundColor: rowBg }]}>
                          <Text style={styles.lineNumber}>{lineIndex + 1}</Text>
                          <Text selectable style={[styles.diffLineText, { color: textColor }]}>
                            {line || ' '}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </ScrollView>
              ) : (
                <View style={styles.emptyWrap}>
                  <Text style={styles.emptyText}>
                    {t('桌面端仅返回了该文件的路径记录，未包含逐行补丁内容。')}
                  </Text>
                </View>
              )}
            </ScrollView>
          </>
        ) : null}
      </View>
    </Modal>
  );
}

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

const useStyles = themedStyles(({ C, atmosphere }) => ({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  headerTitle: {
    color: C.text,
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.25,
  },
  totalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  totalCount: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  added: {
    color: C.green,
    fontSize: 11.5,
    fontWeight: '600',
  },
  removed: {
    color: C.red,
    fontSize: 11.5,
    fontWeight: '600',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 38,
  },
  tabsBar: {
    maxHeight: 48,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  tabs: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    alignItems: 'center',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabActive: {
    backgroundColor: C.cardRaised,
    borderColor: C.strongBorder,
  },
  tabName: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '500',
    maxWidth: 150,
  },
  tabNameActive: {
    color: C.text,
    fontWeight: '600',
  },
  tabAdd: {
    color: C.green,
    fontSize: 11,
    fontWeight: '600',
  },
  tabDel: {
    color: C.red,
    fontSize: 11,
    fontWeight: '600',
  },
  pathBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.sheet2,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    gap: 10,
  },
  pathMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kindChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: C.active,
  },
  kindText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '600',
  },
  fullPath: {
    flex: 1,
    color: C.text,
    fontSize: 11.5,
    fontFamily: MONO,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  pathActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  revertBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.red,
  },
  revertText: {
    color: C.red,
    fontSize: 11.5,
    fontWeight: '600',
  },
  copyText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '500',
  },
  diffScroll: {
    flex: 1,
  },
  diffContent: {
    paddingVertical: 10,
  },
  diffBlock: {
    minWidth: '100%',
  },
  diffLineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  lineNumber: {
    width: 34,
    color: C.text3,
    fontSize: 10.5,
    fontFamily: MONO,
    textAlign: 'right',
    paddingRight: 10,
  },
  diffLineText: {
    fontSize: 11.5,
    lineHeight: 17,
    fontFamily: MONO,
  },
  emptyWrap: {
    padding: 28,
    alignItems: 'center',
  },
  emptyText: {
    color: C.text2,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.65,
  },
}));
