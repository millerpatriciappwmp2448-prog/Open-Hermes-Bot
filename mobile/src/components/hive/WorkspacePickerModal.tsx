import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { HiveWorkspace } from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { BackIcon, CheckIcon, ChevronIcon, FolderIcon, PlusIcon, TrashIcon } from '../Icons';

export type WorkspaceBrowseResult = {
  currentPath: string;
  parentPath: string;
  entries: Array<{ name: string; path: string }>;
};

export function WorkspacePickerModal({
  visible,
  onClose,
  mode = 'filter',
  workspaces,
  selectedPath,
  totalSessions,
  onSelectPath,
  onAddWorkspace,
  onDeleteWorkspace,
  onBrowsePath,
}: {
  visible: boolean;
  onClose: () => void;
  /** 'filter' shows "全部对话"; 'directory' shows "主目录" */
  mode?: 'filter' | 'directory';
  workspaces: HiveWorkspace[];
  selectedPath: string;
  totalSessions: number;
  onSelectPath: (path: string) => void;
  onAddWorkspace: (input: { name: string; path: string }) => Promise<void> | void;
  onDeleteWorkspace: (path: string) => Promise<void> | void;
  onBrowsePath?: (dirPath: string) => Promise<WorkspaceBrowseResult>;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  // Real PC Directory Browser state
  const [browsing, setBrowsing] = useState(false);
  const [browsePath, setBrowsePath] = useState('');
  const [browseParent, setBrowseParent] = useState('');
  const [browseEntries, setBrowseEntries] = useState<Array<{ name: string; path: string }>>([]);
  const [browseLoading, setBrowseLoading] = useState(false);

  const loadDirectory = useCallback(async (dirPath: string) => {
    if (!onBrowsePath) return;
    setBrowseLoading(true);
    setErrMsg('');
    try {
      const res = await onBrowsePath(dirPath);
      setBrowsePath(res.currentPath || '');
      setBrowseParent(res.parentPath || '');
      setBrowseEntries(Array.isArray(res.entries) ? res.entries : []);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : t('无法读取电脑目录内容。'));
    } finally {
      setBrowseLoading(false);
    }
  }, [onBrowsePath]);

  useEffect(() => {
    if (!visible) {
      setAdding(false);
      setManaging(false);
      setBrowsing(false);
      setErrMsg('');
    }
  }, [visible]);

  async function commitAdd(targetPath: string, targetName = '') {
    const cleanPath = targetPath.trim();
    if (!cleanPath || saving) return;
    setSaving(true);
    setErrMsg('');
    try {
      const parts = cleanPath.split(/[\\/]+/).filter(Boolean);
      const derivedName = targetName.trim() || parts[parts.length - 1] || cleanPath;
      await onAddWorkspace({ name: derivedName, path: cleanPath });
      onSelectPath(cleanPath);
      setNewPath('');
      setNewName('');
      setAdding(false);
      setBrowsing(false);
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : t('无法添加该工作区，请确认电脑上存在此文件夹。'));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(dirPath: string) {
    setErrMsg('');
    try {
      await onDeleteWorkspace(dirPath);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : t('删除工作区失败。'));
    }
  }

  const allLabel = mode === 'filter' ? t('全部对话') : t('主目录');

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.scrimWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭')} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.titleRow}>
            <View style={styles.titleLeft}>
              {browsing ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (browsePath) {
                      void loadDirectory(browseParent);
                    } else {
                      setBrowsing(false);
                    }
                  }}
                  style={({ pressed }) => [styles.backMiniBtn, pressed && styles.pressed]}
                >
                  <BackIcon size={14} color={C.text} />
                </Pressable>
              ) : null}
              <Text style={styles.title} numberOfLines={1}>
                {browsing ? t('浏览电脑文件夹') : t('工作区')}
              </Text>
            </View>
            {browsing ? (
              <Pressable onPress={() => setBrowsing(false)} style={styles.doneMiniBtn}>
                <Text style={styles.doneMiniText}>{t('返回')}</Text>
              </Pressable>
            ) : managing ? (
              <Pressable onPress={() => setManaging(false)} style={styles.doneMiniBtn}>
                <Text style={styles.doneMiniText}>{t('完成')}</Text>
              </Pressable>
            ) : null}
          </View>

          {browsing ? (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollBody}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.browseBar}>
                <Text style={styles.browsePathText} numberOfLines={2}>
                  {browsePath || t('选择电脑磁盘或常用目录')}
                </Text>
                {browsePath ? (
                  <Pressable
                    disabled={saving}
                    onPress={() => void commitAdd(browsePath)}
                    style={({ pressed }) => [styles.pickCurrentBtn, pressed && styles.pressed]}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color={INK.onPaper} />
                    ) : (
                      <Text style={styles.pickCurrentText}>{t('选择此目录')}</Text>
                    )}
                  </Pressable>
                ) : null}
              </View>

              {errMsg ? <Text style={styles.errText}>{errMsg}</Text> : null}

              {browseLoading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator color={C.text2} />
                </View>
              ) : browseEntries.length ? (
                <View style={styles.card}>
                  {browseEntries.map((entry, idx) => (
                    <Pressable
                      key={entry.path}
                      accessibilityRole="button"
                      onPress={() => void loadDirectory(entry.path)}
                      style={({ pressed }) => [
                        styles.row,
                        idx > 0 && styles.rowDivider,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.rowIcon}>
                        <FolderIcon size={17} color={C.text2} />
                      </View>
                      <View style={styles.rowCopy}>
                        <Text style={styles.rowTitle} numberOfLines={1}>{entry.name}</Text>
                        <Text style={styles.rowSub} numberOfLines={1}>{entry.path}</Text>
                      </View>
                      <ChevronIcon size={13} color={C.text2} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyText}>{t('该目录下没有更多子文件夹，可直接点击上方「选择此目录」。')}</Text>
                </View>
              )}
            </ScrollView>
          ) : (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollBody}
              keyboardShouldPersistTaps="handled"
            >
              {/* Card 1: All Conversations / Home Directory */}
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onSelectPath('');
                    onClose();
                  }}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}>
                    <FolderIcon size={17} color={C.text2} />
                  </View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>{allLabel}</Text>
                    {mode === 'directory' ? (
                      <Text style={styles.rowSub}>{t('使用电脑端默认目录')}</Text>
                    ) : null}
                  </View>
                  {mode === 'filter' ? (
                    <Text style={styles.countText}>{totalSessions}</Text>
                  ) : null}
                  {selectedPath === '' ? <CheckIcon size={17} color={C.blue} /> : null}
                </Pressable>
              </View>

              {/* Card 2: Discovered & Saved Desktop Workspaces */}
              {workspaces.length > 0 ? (
                <View style={styles.card}>
                  {workspaces.map((ws, idx) => {
                    const isSelected = selectedPath === ws.path;
                    return (
                      <Pressable
                        key={ws.id || ws.path}
                        accessibilityRole="button"
                        onPress={() => {
                          if (managing) return;
                          onSelectPath(ws.path);
                          onClose();
                        }}
                        style={({ pressed }) => [
                          styles.row,
                          idx > 0 && styles.rowDivider,
                          pressed && !managing && styles.pressed,
                        ]}
                      >
                        <View style={styles.rowIcon}>
                          <FolderIcon size={17} color={C.text2} />
                        </View>
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowTitle} numberOfLines={1}>
                            {ws.name}
                          </Text>
                          <Text style={styles.rowSub} numberOfLines={1}>
                            {ws.path}
                          </Text>
                        </View>
                        {managing && ws.custom ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('删除')}
                            onPress={() => void handleRemove(ws.path)}
                            style={({ pressed }) => [styles.deleteBtn, pressed && styles.pressed]}
                          >
                            <TrashIcon size={15} color={C.red} />
                          </Pressable>
                        ) : (
                          <>
                            {ws.count > 0 ? <Text style={styles.countText}>{ws.count}</Text> : null}
                            {isSelected ? <CheckIcon size={17} color={C.blue} /> : null}
                          </>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {errMsg ? <Text style={styles.errText}>{errMsg}</Text> : null}

              {/* Inline Add Workspace Form */}
              {adding ? (
                <View style={styles.addCard}>
                  <View style={styles.addHeaderRow}>
                    <Text style={styles.addTitle}>{t('添加电脑文件夹路径')}</Text>
                    {onBrowsePath ? (
                      <Pressable
                        onPress={() => {
                          setBrowsing(true);
                          void loadDirectory('');
                        }}
                        style={({ pressed }) => [styles.browseTriggerBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.browseTriggerText}>{t('浏览电脑目录')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <TextInput
                    value={newPath}
                    onChangeText={setNewPath}
                    placeholder={t('例如：D:\\AI Projects\\MyApp')}
                    placeholderTextColor={C.text3}
                    keyboardAppearance={scheme}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.input}
                  />
                  <TextInput
                    value={newName}
                    onChangeText={setNewName}
                    placeholder={t('显示名称（选填，默认取文件夹名）')}
                    placeholderTextColor={C.text3}
                    keyboardAppearance={scheme}
                    style={styles.input}
                  />
                  <View style={styles.addBtns}>
                    <Pressable
                      onPress={() => {
                        setAdding(false);
                        setNewPath('');
                        setNewName('');
                        setErrMsg('');
                      }}
                      style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.cancelBtnText}>{t('取消')}</Text>
                    </Pressable>
                    <Pressable
                      disabled={!newPath.trim() || saving}
                      onPress={() => void commitAdd(newPath, newName)}
                      style={({ pressed }) => [
                        styles.confirmBtn,
                        (!newPath.trim() || saving) && { opacity: 0.4 },
                        pressed && styles.pressed,
                      ]}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color={INK.onPaper} />
                      ) : (
                        <Text style={styles.confirmBtnText}>{t('添加并选用')}</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {/* Card 3: Add Workspace & Manage Workspaces (exact DSH Go Screenshot 3 layout) */}
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setManaging(false);
                    setErrMsg('');
                    if (onBrowsePath && !adding) {
                      setBrowsing(true);
                      void loadDirectory('');
                    } else {
                      setAdding(prev => !prev);
                    }
                  }}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}>
                    <PlusIcon size={16} color={C.text2} />
                  </View>
                  <Text style={styles.rowTitle}>{t('添加工作区')}</Text>
                  <View style={styles.spacer} />
                  {onBrowsePath ? (
                    <Pressable
                      onPress={() => {
                        setManaging(false);
                        setAdding(prev => !prev);
                      }}
                      hitSlop={8}
                    >
                      <Text style={styles.manualPathLink}>{t('手动输入')}</Text>
                    </Pressable>
                  ) : null}
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setAdding(false);
                    setManaging(prev => !prev);
                  }}
                  style={({ pressed }) => [styles.row, styles.rowDivider, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}>
                    <Text style={styles.slidersGlyph}>☰</Text>
                  </View>
                  <Text style={styles.rowTitle}>{t('管理工作区')}</Text>
                  <View style={styles.spacer} />
                  <ChevronIcon size={13} color={C.text2} />
                </Pressable>
              </View>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  scrimWrap: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: C.scrim,
  },
  scrimTap: {
    flex: 1,
  },
  sheet: {
    maxHeight: '80%',
    backgroundColor: C.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 10,
    paddingBottom: 28,
    ...T.shadow.sheet,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    gap: 10,
  },
  titleLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backMiniBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
  },
  doneMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  doneMiniText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollBody: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 12,
  },
  browseBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  browsePathText: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  pickCurrentBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  pickCurrentText: {
    color: INK.onPaper,
    fontSize: 12.5,
    fontWeight: '600',
  },
  loadingWrap: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyCard: {
    padding: 18,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    alignItems: 'center',
  },
  emptyText: {
    color: C.text2,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  card: {
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
    ...T.shadow.card,
  },
  row: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  rowIcon: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slidersGlyph: {
    color: C.text2,
    fontSize: 15,
  },
  rowCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '500',
  },
  rowSub: {
    color: C.text2,
    fontSize: 12,
  },
  countText: {
    color: C.text2,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
    marginRight: 4,
  },
  spacer: {
    flex: 1,
  },
  manualPathLink: {
    color: C.blue,
    fontSize: 12.5,
    fontWeight: '600',
  },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.recording,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCard: {
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    gap: 10,
  },
  addHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  browseTriggerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  browseTriggerText: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    minHeight: 42,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    color: C.text,
    fontSize: 13.5,
  },
  addBtns: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  cancelBtnText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
  confirmBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: C.paper,
  },
  confirmBtnText: {
    color: INK.onPaper,
    fontSize: 13,
    fontWeight: '600',
  },
  errText: {
    color: C.red,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
  pressed: { opacity: 0.72 },
}), false);
