import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { BotAvatar } from '../components/BotAvatar';
import { CheckIcon, ChevronIcon, TrashIcon } from '../components/Icons';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import {
  departmentAccent,
  mergeDepartmentNames,
  migrateCollapsedSection,
  normalizeDepartmentName,
  readStoredDepartments,
  sameDepartmentName,
  writeDepartments,
} from '../departments';
import type { Bot } from '../data';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { themedStyles } from '../theme';

const STARTER_DEPARTMENTS = [
  () => t('研究组'),
  () => t('开发组'),
  () => t('日常'),
  () => t('工作'),
] as const;

export function DepartmentsScreen() {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const { bots, updateBot } = useStore();
  const [departments, setDepartments] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [editingDepartment, setEditingDepartment] = useState('');
  const [expandedDepartment, setExpandedDepartment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutatingRef = useRef(false);

  const sortedBots = useMemo(
    () => [...bots].sort((left, right) => left.name.localeCompare(right.name)),
    [bots],
  );

  useEffect(() => {
    if (mutatingRef.current) return;
    let active = true;
    void readStoredDepartments()
      .then(stored => {
        if (!active || mutatingRef.current) return;
        setDepartments(mergeDepartmentNames(stored, bots));
      })
      .catch(() => {
        if (!active || mutatingRef.current) return;
        const fromBots = mergeDepartmentNames([], bots);
        if (fromBots.length) setDepartments(fromBots);
        setError(t('部门列表读取失败，请重试。'));
      });
    return () => { active = false; };
  }, [bots]);

  const normalizedInput = normalizeDepartmentName(name);
  const duplicateName = Boolean(
    normalizedInput &&
    departments.some(
      item => !sameDepartmentName(item, editingDepartment) && sameDepartmentName(item, normalizedInput),
    ),
  );
  const unchangedRename = Boolean(editingDepartment && normalizedInput === editingDepartment);
  const submitDisabled = busy || !normalizedInput || duplicateName || unchangedRename;

  const assignedCount = bots.filter(bot => Boolean(normalizeDepartmentName(bot.section))).length;
  const unassignedCount = Math.max(0, bots.length - assignedCount);

  async function saveDepartmentList(next: string[]) {
    const saved = await writeDepartments(next);
    setDepartments(saved);
    return saved;
  }

  async function createDepartment(rawValue?: string) {
    const value = normalizeDepartmentName(rawValue ?? name);
    if (!value || departments.some(item => sameDepartmentName(item, value))) return;
    mutatingRef.current = true;
    setBusy(true);
    setError('');
    try {
      await saveDepartmentList([...departments, value]);
      void Haptics.selectionAsync().catch(() => undefined);
      if (rawValue === undefined) setName('');
    } catch {
      setError(t('部门保存失败，请重试。'));
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  }

  async function renameDepartment(previous: string) {
    const nextName = normalizeDepartmentName(name);
    if (
      !nextName ||
      nextName === previous ||
      departments.some(item => !sameDepartmentName(item, previous) && sameDepartmentName(item, nextName))
    ) {
      return;
    }
    mutatingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const assigned = bots.filter(item => sameDepartmentName(item.section, previous));
      for (const bot of assigned) {
        await updateBot(bot.id, { section: nextName });
      }
      await saveDepartmentList([
        ...departments.filter(item => !sameDepartmentName(item, previous)),
        nextName,
      ]);
      await migrateCollapsedSection(previous, nextName);
      if (expandedDepartment === previous) setExpandedDepartment(nextName);
      setName('');
      setEditingDepartment('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('部门重命名失败，请重试。'));
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  }

  async function deleteDepartment(department: string) {
    if (busy) return;
    mutatingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const assigned = bots.filter(bot => sameDepartmentName(bot.section, department));
      for (const bot of assigned) {
        await updateBot(bot.id, { section: '' });
      }
      await saveDepartmentList(departments.filter(item => !sameDepartmentName(item, department)));
      await migrateCollapsedSection(department, null);
      if (sameDepartmentName(editingDepartment, department)) {
        setEditingDepartment('');
        setName('');
      }
      if (sameDepartmentName(expandedDepartment, department)) {
        setExpandedDepartment('');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('部门删除失败，请重试。'));
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  }

  async function assign(botId: string, department: string) {
    if (busy) return;
    mutatingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const clean = normalizeDepartmentName(department);
      await updateBot(botId, { section: clean });
      if (clean && !departments.some(item => sameDepartmentName(item, clean))) {
        await saveDepartmentList([...departments, clean]);
      }
      void Haptics.selectionAsync().catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('部门分配失败，请重试。'));
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  }

  function cancelEditing() {
    setEditingDepartment('');
    setName('');
    setError('');
  }

  function platformTagOf(bot: Bot): { label: string; bg: string; color: string } {
    if (bot.nativeBinding?.provider === 'cue') {
      return { label: 'Cue', bg: '#8b5cf620', color: '#9b87f5' };
    }
    if (bot.nativeBinding?.provider === 'muse') {
      return { label: 'Muse', bg: '#2563eb20', color: '#5796ff' };
    }
    if (bot.capabilities?.includes('codex-supervisor')) {
      return { label: 'Codex', bg: C.selected, color: C.green };
    }
    return { label: bot.role || 'Hermes', bg: C.field, color: INK.quiet };
  }

  const editingAccent = editingDepartment ? departmentAccent(editingDepartment) : C.blue;

  return (
    <Page title={t('部门管理')}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
      >
        <View style={styles.summaryCard}>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryValue}>{departments.length}</Text>
            <Text style={styles.summaryLabel}>{t('已建部门')}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryValue}>{assignedCount}</Text>
            <Text style={styles.summaryLabel}>{t('已分组')}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryValue}>{unassignedCount}</Text>
            <Text style={styles.summaryLabel}>{t('未分组')}</Text>
          </View>
        </View>

        <Hint>
          {t('创建部门并分配智能体。部门会显示在主会话列表中，可在那里折叠或展开。')}
        </Hint>

        <View
          style={[
            styles.formCard,
            editingDepartment ? { borderColor: `${editingAccent}66` } : null,
          ]}
        >
          {editingDepartment ? (
            <View style={styles.editingBanner}>
              <View style={styles.editingBannerLeft}>
                <View style={[styles.colorDot, { backgroundColor: editingAccent }]} />
                <Text numberOfLines={1} style={styles.editingBannerText}>
                  {t('正在重命名：{0}', { '0': editingDepartment })}
                </Text>
              </View>
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('取消编辑')}
                onPress={cancelEditing}
                style={({ pressed }) => [styles.cancelPill, pressed && styles.pressed]}
              >
                <Text style={styles.cancelPillText}>{t('取消编辑')}</Text>
              </Pressable>
            </View>
          ) : null}

          <Field
            label={editingDepartment ? t('重命名部门') : t('新部门名称')}
            value={name}
            onChange={setName}
            placeholder={t('例如：研究组')}
            editable={!busy}
          />

          {duplicateName ? (
            <Text style={styles.validationText}>{t('该部门名称已存在。')}</Text>
          ) : null}

          <PrimaryButton
            label={editingDepartment ? t('保存部门名称') : t('创建部门')}
            disabled={submitDisabled}
            onPress={() =>
              void (editingDepartment ? renameDepartment(editingDepartment) : createDepartment())
            }
          />

          {departments.length === 0 && !editingDepartment ? (
            <View style={styles.starterWrap}>
              <Text style={styles.starterLabel}>{t('快速创建')}</Text>
              <View style={styles.starterRow}>
                {STARTER_DEPARTMENTS.map(resolvePreset => {
                  const preset = resolvePreset();
                  const accent = departmentAccent(preset);
                  return (
                    <Pressable
                      key={preset}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('创建部门')} ${preset}`}
                      onPress={() => void createDepartment(preset)}
                      style={({ pressed }) => [
                        styles.starterChip,
                        pressed && styles.pressed,
                        busy && styles.disabled,
                      ]}
                    >
                      <View style={[styles.chipDot, { backgroundColor: accent }]} />
                      <Text style={styles.starterChipText}>+ {preset}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>

        {error ? (
          <View style={styles.errorBanner}>
            <Text accessibilityRole="alert" style={styles.errorText}>
              {error}
            </Text>
          </View>
        ) : null}

        <SectionLabel>{t('已建部门')}</SectionLabel>
        {departments.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{t('还没有创建部门')}</Text>
            <Text style={styles.emptyMeta}>
              {t('输入名称或点击上方快捷标签创建部门，即可在首页按部门折叠查看智能体。')}
            </Text>
          </View>
        ) : (
          <View style={styles.deptList}>
            {departments.map(department => {
              const accent = departmentAccent(department);
              const members = sortedBots.filter(bot => sameDepartmentName(bot.section, department));
              const isEditing = sameDepartmentName(editingDepartment, department);
              const isExpanded = sameDepartmentName(expandedDepartment, department);
              const memberSummary = members.length
                ? members.slice(0, 4).map(bot => bot.name).join('、') +
                  (members.length > 4 ? ` +${members.length - 4}` : '')
                : t('暂未分配智能体');

              return (
                <Card key={department}>
                  <View
                    style={[
                      styles.deptCardInner,
                      isEditing && { backgroundColor: `${accent}0d` },
                    ]}
                  >
                    <Pressable
                      onPress={() => setExpandedDepartment(isExpanded ? '' : department)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: isExpanded }}
                      style={({ pressed }) => [styles.deptHeader, pressed && styles.deptHeaderPressed]}
                    >
                      <View
                        style={[
                          styles.deptIconBox,
                          { backgroundColor: `${accent}1a`, borderColor: `${accent}40` },
                        ]}
                      >
                        <View style={[styles.deptIconDot, { backgroundColor: accent }]} />
                      </View>
                      <View style={styles.deptCopy}>
                        <View style={styles.deptTitleRow}>
                          <Text numberOfLines={1} style={styles.deptName}>
                            {department}
                          </Text>
                          <View
                            style={[
                              styles.countBadge,
                              members.length > 0 && {
                                backgroundColor: `${accent}1c`,
                                borderColor: `${accent}36`,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.countBadgeText,
                                members.length > 0 && { color: accent },
                              ]}
                            >
                              {t('{0} 个智能体', { '0': members.length })}
                            </Text>
                          </View>
                        </View>
                        <Text numberOfLines={1} style={styles.deptMembersSummary}>
                          {memberSummary}
                        </Text>
                      </View>

                      {members.length > 0 ? (
                        <View style={styles.miniAvatarStack}>
                          {members.slice(0, 3).map((member, index) => (
                            <View
                              key={member.id}
                              style={[styles.miniAvatarItem, index > 0 && styles.miniAvatarOverlap]}
                            >
                              <BotAvatar
                                shape={member.shape || 'cercle'}
                                color={member.color || '#8b5cf6'}
                                provider={member.nativeBinding?.provider}
                                avatarStyle={member.avatarStyle || member.nativeBinding?.avatarStyle}
                                size={22}
                                animated={false}
                                ringColor={C.card}
                              />
                            </View>
                          ))}
                        </View>
                      ) : null}

                      <View
                        style={[
                          styles.chevronWrap,
                          isExpanded && styles.chevronExpanded,
                        ]}
                      >
                        <ChevronIcon size={12} color={INK.quiet} />
                      </View>
                    </Pressable>

                    {isExpanded ? (
                      <View style={styles.memberDrawer}>
                        {members.length > 0 ? (
                          members.map((member, idx) => (
                            <View
                              key={member.id}
                              style={[styles.memberRow, idx > 0 && styles.memberRowBorder]}
                            >
                              <BotAvatar
                                shape={member.shape || 'cercle'}
                                color={member.color || '#8b5cf6'}
                                provider={member.nativeBinding?.provider}
                                avatarStyle={member.avatarStyle || member.nativeBinding?.avatarStyle}
                                size={26}
                                animated={false}
                                ringColor={C.cardRaised}
                              />
                              <Text numberOfLines={1} style={styles.memberRowName}>
                                {member.name}
                              </Text>
                              <Pressable
                                disabled={busy}
                                accessibilityRole="button"
                                accessibilityLabel={`${member.name} · ${t('移出部门')}`}
                                onPress={() => void assign(member.id, '')}
                                style={({ pressed }) => [
                                  styles.removeMemberBtn,
                                  pressed && styles.pressed,
                                  busy && styles.disabled,
                                ]}
                              >
                                <Text style={styles.removeMemberText}>{t('移出部门')}</Text>
                              </Pressable>
                            </View>
                          ))
                        ) : (
                          <Text style={styles.memberEmptyText}>
                            {t('在下方“分配智能体”中点选此部门即可加入。')}
                          </Text>
                        )}
                      </View>
                    ) : null}

                    <View style={styles.deptActions}>
                      <Pressable
                        disabled={busy}
                        onPress={() => {
                          setEditingDepartment(department);
                          setName(department);
                          setError('');
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`${t('重命名部门')} ${department}`}
                        style={({ pressed }) => [
                          styles.actionBtn,
                          styles.actionBtnRename,
                          isEditing && { borderColor: `${accent}66`, backgroundColor: `${accent}18` },
                          pressed && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={[styles.actionBtnText, { color: isEditing ? accent : C.green }]}>
                          {t('重命名部门')}
                        </Text>
                      </Pressable>

                      <Pressable
                        disabled={busy}
                        onPress={() =>
                          Alert.alert(
                            t('删除部门'),
                            t('删除部门后，所属智能体将移至最近。'),
                            [
                              { text: t('取消'), style: 'cancel' },
                              {
                                text: t('删除'),
                                style: 'destructive',
                                onPress: () => void deleteDepartment(department),
                              },
                            ],
                          )
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`${t('删除部门')} ${department}`}
                        style={({ pressed }) => [
                          styles.actionBtn,
                          styles.actionBtnDelete,
                          pressed && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <TrashIcon size={12} color={C.red} />
                        <Text style={[styles.actionBtnText, { color: C.red }]}>
                          {t('删除部门')}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>
        )}

        <SectionLabel>{t('分配智能体')}</SectionLabel>
        {sortedBots.length ? (
          <View style={styles.botList}>
            {sortedBots.map(bot => {
              const currentSection = normalizeDepartmentName(bot.section);
              const currentAccent = currentSection ? departmentAccent(currentSection) : '';
              const badge = platformTagOf(bot);
              const choices = [
                { id: '', label: t('未分配部门') },
                ...departments.map(department => ({ id: department, label: department })),
              ];

              return (
                <Card key={bot.id}>
                  <View style={styles.botCardInner}>
                    <View style={styles.botHeader}>
                      <BotAvatar
                        shape={bot.shape || 'cercle'}
                        color={bot.color || '#8b5cf6'}
                        provider={bot.nativeBinding?.provider}
                        avatarStyle={bot.avatarStyle || bot.nativeBinding?.avatarStyle}
                        size={38}
                        animated={false}
                        ringColor={C.card}
                      />
                      <View style={styles.botCopy}>
                        <View style={styles.botTitleRow}>
                          <Text numberOfLines={1} style={styles.botName}>
                            {bot.name}
                          </Text>
                          <View style={[styles.platformBadge, { backgroundColor: badge.bg }]}>
                            <Text style={[styles.platformBadgeText, { color: badge.color }]}>
                              {badge.label}
                            </Text>
                          </View>
                        </View>
                        <Text numberOfLines={1} style={styles.botMeta}>
                          {bot.tag || bot.role}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.currentSectionPill,
                          currentSection
                            ? {
                                backgroundColor: `${currentAccent}1a`,
                                borderColor: `${currentAccent}40`,
                              }
                            : null,
                        ]}
                      >
                        {currentSection ? (
                          <View style={[styles.chipDot, { backgroundColor: currentAccent }]} />
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.currentSectionText,
                            currentSection ? { color: currentAccent } : null,
                          ]}
                        >
                          {currentSection || t('未分配部门')}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.choiceGrid}>
                      {choices.map(choice => {
                        const selected = choice.id
                          ? sameDepartmentName(currentSection, choice.id)
                          : !currentSection;
                        const chipAccent = choice.id ? departmentAccent(choice.id) : '';
                        return (
                          <Pressable
                            key={choice.id || 'unassigned'}
                            disabled={busy || selected}
                            accessibilityRole="button"
                            accessibilityState={{ selected, disabled: busy || selected }}
                            accessibilityLabel={`${bot.name} · ${choice.label}`}
                            onPress={() => void assign(bot.id, choice.id)}
                            style={({ pressed }) => [
                              styles.choicePill,
                              selected && (choice.id
                                ? {
                                    backgroundColor: `${chipAccent}22`,
                                    borderColor: chipAccent,
                                  }
                                : styles.choicePillSelectedNeutral),
                              pressed && !selected && styles.pressed,
                              busy && styles.disabled,
                            ]}
                          >
                            {choice.id ? (
                              <View
                                style={[
                                  styles.chipDot,
                                  { backgroundColor: chipAccent, opacity: selected ? 1 : 0.72 },
                                ]}
                              />
                            ) : null}
                            <Text
                              style={[
                                styles.choicePillText,
                                selected && (choice.id
                                  ? { color: chipAccent, fontWeight: '700' }
                                  : styles.choicePillTextSelectedNeutral),
                              ]}
                            >
                              {choice.label}
                            </Text>
                            {selected ? (
                              <CheckIcon
                                size={11}
                                color={choice.id ? chipAccent : INK.onPaper}
                              />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyMeta}>{t('还没有可分配的智能体。')}</Text>
          </View>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { padding: 16, paddingBottom: 32, gap: 10 },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  summaryCell: { flex: 1, alignItems: 'center', gap: 2 },
  summaryValue: {
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  summaryDivider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: C.hairline },

  formCard: {
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    padding: 12,
    gap: 10,
  },
  editingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
  },
  editingBannerLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0 },
  editingBannerText: { color: C.text, fontSize: 12, fontWeight: '600', flexShrink: 1 },
  cancelPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  cancelPillText: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  validationText: { color: C.red, fontSize: 11.5, marginTop: -4 },

  starterWrap: {
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
    gap: 7,
  },
  starterLabel: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  starterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  starterChipText: { color: C.text, fontSize: 12, fontWeight: '500' },

  errorBanner: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}44`,
  },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },

  emptyCard: {
    borderRadius: 14,
    padding: 16,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    gap: 4,
  },
  emptyTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  emptyMeta: { color: INK.quiet, fontSize: 12, lineHeight: 18 },

  deptList: { gap: 10 },
  deptCardInner: { overflow: 'hidden' },
  deptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  deptHeaderPressed: { backgroundColor: C.field },
  deptIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deptIconDot: { width: 10, height: 10, borderRadius: 5 },
  colorDot: { width: 8, height: 8, borderRadius: 4 },
  deptCopy: { flex: 1, minWidth: 0, gap: 3 },
  deptTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  deptName: { color: C.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  countBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  countBadgeText: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  deptMembersSummary: { color: INK.quiet, fontSize: 11.5 },

  miniAvatarStack: { flexDirection: 'row', alignItems: 'center' },
  miniAvatarItem: { borderRadius: 99 },
  miniAvatarOverlap: { marginLeft: -7 },
  chevronWrap: { width: 16, alignItems: 'center', justifyContent: 'center' },
  chevronExpanded: { transform: [{ rotate: '90deg' }] },

  memberDrawer: {
    marginHorizontal: 12,
    marginBottom: 10,
    borderRadius: 11,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 6,
  },
  memberRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  memberRowName: { flex: 1, color: C.text, fontSize: 12.5, fontWeight: '500' },
  removeMemberBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  removeMemberText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  memberEmptyText: { color: INK.quiet, fontSize: 11.5, paddingVertical: 6 },

  deptActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  actionBtn: {
    flex: 1,
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  actionBtnRename: {
    backgroundColor: C.field,
    borderColor: C.line,
  },
  actionBtnDelete: {
    backgroundColor: `${C.red}10`,
    borderColor: `${C.red}2e`,
  },
  actionBtnText: { fontSize: 12, fontWeight: '600' },

  botList: { gap: 10 },
  botCardInner: { padding: 12, gap: 10 },
  botHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  botCopy: { flex: 1, minWidth: 0, gap: 2 },
  botTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  botName: { color: C.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  platformBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99 },
  platformBadgeText: { fontSize: 9.5, fontWeight: '700' },
  botMeta: { color: INK.quiet, fontSize: 11.5 },
  currentSectionPill: {
    maxWidth: 116,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  currentSectionText: { color: INK.quiet, fontSize: 11, fontWeight: '600', flexShrink: 1 },

  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  choicePillSelectedNeutral: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  choicePillText: { color: C.text2, fontSize: 12, fontWeight: '500' },
  choicePillTextSelectedNeutral: { color: INK.onPaper, fontWeight: '700' },
  chipDot: { width: 6, height: 6, borderRadius: 3 },

  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.55 },
}));
