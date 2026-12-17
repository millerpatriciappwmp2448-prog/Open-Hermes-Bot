import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  clearGroupSharedMemory,
  EMPTY_GROUP_SHARED_MEMORY,
  readGroupSharedMemory,
  subscribeGroupSharedMemory,
  writeGroupSharedMemory,
  type GroupSharedMemory,
} from '../groupMemory';
import { t, useTranslation } from '../i18n';
import { ACCENTS, themedStyles } from '../theme';
import { CloseIcon, PlusIcon, SparklesIcon } from './Icons';
import { Sheet } from './Sheet';

export function GroupMemorySheet({
  visible,
  onClose,
  groupKey,
  groupName,
  onGoalCleared,
}: {
  visible: boolean;
  onClose: () => void;
  groupKey: string;
  groupName: string;
  onGoalCleared?: (clearedGoal: string) => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const useDim = useWindowDimensions as (() => { height: number }) | undefined;
  const winHeight = typeof useDim === 'function' ? useDim().height : 844;
  const bodyMaxHeight = Math.min(540, Math.max(280, Math.round(winHeight * 0.56)));

  const [draft, setDraft] = useState<GroupSharedMemory>(EMPTY_GROUP_SHARED_MEMORY);
  const initialGoalRef = useRef('');
  const [decisionInput, setDecisionInput] = useState('');
  const [taskInput, setTaskInput] = useState('');
  const [savedFlag, setSavedFlag] = useState(false);

  useEffect(() => {
    if (!visible || !groupKey) return;
    let active = true;
    setSavedFlag(false);
    setDecisionInput('');
    setTaskInput('');
    void readGroupSharedMemory(groupKey).then(mem => {
      if (!active) return;
      initialGoalRef.current = mem.goal || '';
      setDraft(mem);
    });
    const unsub = subscribeGroupSharedMemory(groupKey, next => {
      if (!active) return;
      setDraft(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [groupKey, visible]);

  const addDecision = () => {
    const clean = decisionInput.trim();
    if (!clean) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setDecisionInput('');
    setDraft(prev => ({
      ...prev,
      decisions: [
        ...prev.decisions,
        { id: `dec-manual-${Date.now()}`, text: clean, author: t('你'), createdAt: Date.now() },
      ].slice(-12),
    }));
  };

  const addTask = () => {
    const clean = taskInput.trim();
    if (!clean) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setTaskInput('');
    setDraft(prev => ({
      ...prev,
      openTasks: [
        ...prev.openTasks,
        { id: `task-manual-${Date.now()}`, text: clean, author: t('你'), createdAt: Date.now() },
      ].slice(-12),
    }));
  };

  const handleSave = async () => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const prevGoal = initialGoalRef.current.trim();
    const saved = await writeGroupSharedMemory(groupKey, draft);
    setDraft(saved);
    initialGoalRef.current = saved.goal || '';
    if (prevGoal && !saved.goal.trim()) {
      onGoalCleared?.(prevGoal);
    }
    setSavedFlag(true);
    setTimeout(() => setSavedFlag(false), 1800);
  };

  const handleClear = () => {
    const prevGoal = draft.goal.trim() || initialGoalRef.current.trim();
    Alert.alert(
      t('清空群共享记忆'),
      t('确定要清空该群的目标、结论与分工记忆吗？群内聊天消息不会被删除。'),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('清空黑板'),
          style: 'destructive',
          onPress: () => {
            void clearGroupSharedMemory(groupKey).then(() => {
              initialGoalRef.current = '';
              setDraft({ ...EMPTY_GROUP_SHARED_MEMORY });
              if (prevGoal) onGoalCleared?.(prevGoal);
            });
          },
        },
      ],
    );
  };

  return (
    <Sheet visible={visible} onClose={onClose} height="88%" avoidKeyboard>
      <View testID="group-memory-sheet" style={styles.container}>
        <View style={styles.headerCard}>
          <View style={styles.headerIconBox}>
            <SparklesIcon size={18} color={ACCENTS.blue} />
          </View>
          <View style={styles.headerCopy}>
            <View style={styles.headerTitleRow}>
              <Text style={styles.title} numberOfLines={1}>{t('群共享记忆')}</Text>
              <View style={styles.hivePill}>
                <Text style={styles.hivePillText}>HIVE</Text>
              </View>
            </View>
            <Text style={styles.sub} numberOfLines={1}>{groupName || t('群组')}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={12} color={INK.quiet} />
          </Pressable>
        </View>

        <ScrollView style={{ maxHeight: bodyMaxHeight }} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
          <View style={styles.cardRow}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.cardTitle}>{t('自动同步给群成员')}</Text>
              <Text style={styles.cardSub}>{t('每轮协作自动提炼目标与结论，并在派单时注入成员上下文。')}</Text>
            </View>
            <Switch
              testID="group-memory-toggle"
              value={draft.enabled}
              onValueChange={val => setDraft(prev => ({ ...prev, enabled: val }))}
            />
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionLabel}>{t('群目标')}</Text>
            <TextInput
              testID="group-memory-goal-input"
              value={draft.goal}
              onChangeText={goal => setDraft(prev => ({ ...prev, goal }))}
              placeholder={t('例如：完成 iOS 语音通话稳定性优化与文档汇总')}
              placeholderTextColor={INK.meta}
              style={styles.input}
            />
          </View>

          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionLabel}>{t('已确认结论')}</Text>
              <View style={styles.countPill}><Text style={styles.countText}>{draft.decisions.length}</Text></View>
            </View>
            {draft.decisions.length === 0 ? (
              <Text style={styles.emptyHint}>{t('暂无结论记录；群成员回复时若包含“结论：”会自动沉淀到这里。')}</Text>
            ) : (
              draft.decisions.map(item => (
                <View key={item.id} style={styles.itemRow}>
                  <View style={styles.itemCopy}>
                    <Text style={styles.itemText}>{item.text}</Text>
                    {item.author ? <Text style={styles.itemMeta}>{item.author}</Text> : null}
                  </View>
                  <Pressable
                    onPress={() => setDraft(prev => ({ ...prev, decisions: prev.decisions.filter(d => d.id !== item.id) }))}
                    style={({ pressed }) => [styles.removeBtn, pressed && styles.pressed]}
                  >
                    <CloseIcon size={10} color={INK.quiet} />
                  </Pressable>
                </View>
              ))
            )}
            <View style={styles.inlineAddRow}>
              <TextInput
                testID="group-memory-add-decision-input"
                value={decisionInput}
                onChangeText={setDecisionInput}
                placeholder={t('添加一条已确认结论…')}
                placeholderTextColor={INK.meta}
                style={[styles.input, { flex: 1 }]}
                returnKeyType="done"
                onSubmitEditing={addDecision}
              />
              <Pressable
                testID="group-memory-add-decision-btn"
                onPress={addDecision}
                style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
              >
                <PlusIcon size={11} color={C.text} />
                <Text style={styles.smallPillText}>{t('添加')}</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionLabel}>{t('进行中分工 / 待办')}</Text>
              <View style={styles.countPill}><Text style={styles.countText}>{draft.openTasks.length}</Text></View>
            </View>
            {draft.openTasks.length === 0 ? (
              <Text style={styles.emptyHint}>{t('暂无待办分工；回复中包含“待办：”或“下一步：”会自动写入。')}</Text>
            ) : (
              draft.openTasks.map(item => (
                <View key={item.id} style={styles.itemRow}>
                  <View style={styles.itemCopy}>
                    <Text style={styles.itemText}>{item.text}</Text>
                    {item.author ? <Text style={styles.itemMeta}>{item.author}</Text> : null}
                  </View>
                  <Pressable
                    onPress={() => setDraft(prev => ({ ...prev, openTasks: prev.openTasks.filter(tItem => tItem.id !== item.id) }))}
                    style={({ pressed }) => [styles.removeBtn, pressed && styles.pressed]}
                  >
                    <CloseIcon size={10} color={INK.quiet} />
                  </Pressable>
                </View>
              ))
            )}
            <View style={styles.inlineAddRow}>
              <TextInput
                testID="group-memory-add-task-input"
                value={taskInput}
                onChangeText={setTaskInput}
                placeholder={t('添加一项分工或待办…')}
                placeholderTextColor={INK.meta}
                style={[styles.input, { flex: 1 }]}
                returnKeyType="done"
                onSubmitEditing={addTask}
              />
              <Pressable
                testID="group-memory-add-task-btn"
                onPress={addTask}
                style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
              >
                <PlusIcon size={11} color={C.text} />
                <Text style={styles.smallPillText}>{t('添加')}</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionLabel}>{t('补充笔记')}</Text>
            <TextInput
              testID="group-memory-notes-input"
              value={draft.notes}
              onChangeText={notes => setDraft(prev => ({ ...prev, notes }))}
              placeholder={t('补充背景约束、环境要求或共享备注…')}
              placeholderTextColor={INK.meta}
              multiline
              style={[styles.input, styles.notesInput]}
            />
          </View>
        </ScrollView>

        <View style={styles.footerRow}>
          <Pressable
            onPress={handleClear}
            style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
          >
            <Text style={styles.clearBtnText}>{t('清空黑板')}</Text>
          </Pressable>
          <Pressable
            testID="group-memory-save-btn"
            onPress={() => void handleSave()}
            style={({ pressed }) => [styles.saveBtn, pressed && styles.pressed]}
          >
            <Text style={styles.saveBtnText}>{savedFlag ? t('已保存') : t('保存共享记忆')}</Text>
          </Pressable>
        </View>
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  container: { paddingHorizontal: 16, paddingTop: T.space.xs, paddingBottom: T.space.md, gap: T.space.md },
  headerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: T.radius.sheetCard,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  headerIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563eb18',
  },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: C.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  sub: { color: INK.quiet, fontSize: 11.5 },
  hivePill: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99, backgroundColor: '#2563eb18' },
  hivePillText: { color: '#2563eb', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  bodyContent: { gap: 10, paddingBottom: 8 },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  card: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
  },
  cardTitle: { color: C.text, fontSize: 13, fontWeight: '600' },
  cardSub: { color: INK.quiet, fontSize: 11, lineHeight: 15 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionLabel: { color: INK.quiet, fontSize: 12, fontWeight: '700' },
  countPill: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99, backgroundColor: C.field },
  countText: { color: INK.quiet, fontSize: 10, fontWeight: '700' },
  emptyHint: { color: INK.meta, fontSize: 11.5, lineHeight: 16 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  itemCopy: { flex: 1, minWidth: 0, gap: 2 },
  itemText: { color: C.text, fontSize: 12.5, lineHeight: 17 },
  itemMeta: { color: INK.quiet, fontSize: 10.5 },
  removeBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
  },
  inlineAddRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    color: C.text,
    fontSize: 12.5,
  },
  notesInput: { minHeight: 72, textAlignVertical: 'top' },
  smallPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  smallPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  clearBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 99,
    backgroundColor: '#dc262612',
    borderWidth: 1,
    borderColor: '#dc262630',
  },
  clearBtnText: { color: C.red, fontSize: 12.5, fontWeight: '600' },
  saveBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  saveBtnText: { color: INK.onPaper, fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.72 },
}));
