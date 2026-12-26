import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { HostAgentInfo } from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { AgentBrandBadge } from './HiveVisuals';

export function SecondLookModal({
  visible,
  onClose,
  selfAgentId,
  agents,
  busy,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  selfAgentId: string;
  agents: HostAgentInfo[];
  busy: boolean;
  onSubmit: (input: { reviewers: string[]; focus: string }) => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const candidates = agents.filter(
    a => a.online && !a.readOnly && a.agentId !== selfAgentId && ['codex', 'claude', 'dsh', 'antigravity'].includes(a.agentId),
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [focus, setFocus] = useState('');

  useEffect(() => {
    if (!visible) return;
    setFocus('');
    setPicked(candidates[0] ? [candidates[0].agentId] : []);
  }, [visible, selfAgentId]);

  const toggle = (id: string) => {
    setPicked(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };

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
          <Text style={styles.title}>{t('叫别的 Agent 看看')}</Text>

          {candidates.length ? (
            <>
              <View style={styles.chipRow}>
                {candidates.map(agent => {
                  const selected = picked.includes(agent.agentId);
                  return (
                    <Pressable
                      key={agent.agentId}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      onPress={() => toggle(agent.agentId)}
                      style={({ pressed }) => [
                        styles.chip,
                        selected && styles.chipOn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <AgentBrandBadge agentId={agent.agentId} size={20} />
                      <Text style={[styles.chipText, selected && styles.chipTextOn]}>
                        {agent.displayName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.inputBox}>
                <TextInput
                  value={focus}
                  onChangeText={setFocus}
                  placeholder={t('重点看什么？可以不填')}
                  placeholderTextColor={C.text3}
                  multiline
                  keyboardAppearance={scheme}
                  style={styles.input}
                />
              </View>

              <Pressable
                disabled={busy || !picked.length}
                onPress={() => onSubmit({ reviewers: picked, focus: focus.trim() })}
                style={({ pressed }) => [
                  styles.goBtn,
                  (busy || !picked.length) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={INK.onPaper} />
                ) : (
                  <Text style={styles.goBtnText}>{t('请它看看')}</Text>
                )}
              </Pressable>
              <Text style={styles.hint}>{t('请它独立看一遍，意见带回这里')}</Text>
            </>
          ) : (
            <Text style={styles.hint}>{t('当前电脑上没有其他在线可交互的 Agent，请先确认 Claude / DSH / Codex / Antigravity 已就绪。')}</Text>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  scrimWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: C.scrim },
  scrimTap: { flex: 1 },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 30,
    gap: 14,
    ...T.shadow.sheet,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
  },
  title: { color: C.text, fontSize: 18, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  chipOn: {
    backgroundColor: '#4f62c81c',
    borderColor: '#4f62c866',
  },
  chipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: '#3b4fc4' },
  inputBox: {
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  input: {
    color: C.text,
    fontSize: 14.5,
    minHeight: 48,
    maxHeight: 110,
    textAlignVertical: 'top',
  },
  goBtn: {
    height: 48,
    borderRadius: 16,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goBtnText: { color: INK.onPaper, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  hint: { color: C.text2, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  pressed: { opacity: 0.72 },
}), false);
