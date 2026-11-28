import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { useTheme } from '../theme';

const DEPARTMENTS_KEY = 'hermes.mobile.departments';

export function DepartmentsScreen() {
  useTranslation();
  const { C } = useTheme();
  const { bots, updateBot } = useStore();
  const [departments, setDepartments] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [editingDepartment, setEditingDepartment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sortedBots = useMemo(() => [...bots].sort((left, right) => left.name.localeCompare(right.name)), [bots]);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(DEPARTMENTS_KEY).then(raw => {
      if (!active || !raw) return;
      try {
        const saved = JSON.parse(raw);
        const stored = Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean) : [];
        setDepartments([...new Set([...stored, ...bots.map(bot => bot.section?.trim()).filter((item): item is string => !!item)])].sort());
      } catch { setError(t('部门列表读取失败，请重试。')); }
    }).catch(() => { if (active) setError(t('部门列表读取失败，请重试。')); });
    return () => { active = false; };
  }, [bots]);

  async function saveDepartments(next: string[]) {
    await SecureStore.setItemAsync(DEPARTMENTS_KEY, JSON.stringify(next));
    setDepartments(next);
  }

  async function createDepartment() {
    const value = name.trim().slice(0, 40);
    if (!value || departments.some(item => item.toLocaleLowerCase() === value.toLocaleLowerCase())) return;
    setBusy(true); setError('');
    try { await saveDepartments([...departments, value].sort((left, right) => left.localeCompare(right))); setName(''); }
    catch { setError(t('部门保存失败，请重试。')); }
    finally { setBusy(false); }
  }

  async function renameDepartment(previous: string) {
    const nextName = name.trim().slice(0, 40);
    if (!nextName || nextName === previous || departments.some(item => item !== previous && item.toLocaleLowerCase() === nextName.toLocaleLowerCase())) return;
    setBusy(true); setError('');
    try {
      for (const bot of bots.filter(item => item.section === previous)) await updateBot(bot.id, { section: nextName });
      await saveDepartments([...departments.filter(item => item !== previous), nextName].sort((left, right) => left.localeCompare(right)));
      setName(''); setEditingDepartment('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : t('部门重命名失败，请重试。')); }
    finally { setBusy(false); }
  }

  async function deleteDepartment(department: string) {
    const assigned = bots.filter(bot => bot.section === department);
    if (busy) return;
    setBusy(true); setError('');
    try {
      for (const bot of assigned) await updateBot(bot.id, { section: '' });
      await saveDepartments(departments.filter(item => item !== department));
    } catch (failure) { setError(failure instanceof Error ? failure.message : t('部门删除失败，请重试。')); }
    finally { setBusy(false); }
  }

  async function assign(botId: string, department: string) {
    if (busy) return;
    setBusy(true); setError('');
    try { await updateBot(botId, { section: department }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('部门分配失败，请重试。')); }
    finally { setBusy(false); }
  }

  return <Page title={t('部门管理')}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Hint>{t('创建部门并分配智能体。部门会显示在主会话列表中，可在那里折叠或展开。')}</Hint>
    <Field label={editingDepartment ? t('重命名部门') : t('新部门名称')} value={name} onChange={setName} placeholder={t('例如：研究组')} editable={!busy} />
    <PrimaryButton label={editingDepartment ? t('保存部门名称') : t('创建部门')} disabled={busy || !name.trim() || departments.some(item => item !== editingDepartment && item.toLocaleLowerCase() === name.trim().toLocaleLowerCase())} onPress={() => void (editingDepartment ? renameDepartment(editingDepartment) : createDepartment())} />
    {departments.map(department => <Card key={department}>
      <Row name={department} meta={t('{0} 个智能体', { '0': bots.filter(bot => bot.section === department).length })} chevron={false} />
      <View style={{ paddingHorizontal: 12, paddingBottom: 10, gap: 6 }}>
        <Pressable disabled={busy} onPress={() => { setEditingDepartment(department); setName(department); }} accessibilityRole="button" accessibilityLabel={`${t('重命名部门')} ${department}`}>
          <Text style={{ color: C.green, fontSize: 12 }}>{t('重命名部门')}</Text>
        </Pressable>
        <Pressable disabled={busy} onPress={() => Alert.alert(t('删除部门'), t('删除部门后，所属智能体将移至最近。'), [
          { text: t('取消'), style: 'cancel' },
          { text: t('删除'), style: 'destructive', onPress: () => void deleteDepartment(department) },
        ])} accessibilityRole="button" accessibilityLabel={`${t('删除部门')} ${department}`}>
          <Text style={{ color: C.red, fontSize: 12 }}>{t('删除部门')}</Text>
        </Pressable>
      </View>
    </Card>)}
    <SectionLabel>{t('分配智能体')}</SectionLabel>
    {sortedBots.length ? sortedBots.map(bot => <Card key={bot.id}>
      <Row name={bot.name} meta={bot.role} value={bot.section || t('未分配部门')} chevron={false} />
      <View style={{ padding: 12, paddingTop: 0, flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
        {[{ id: '', label: t('未分配部门') }, ...departments.map(department => ({ id: department, label: department }))].map(choice => {
          const selected = (bot.section || '') === choice.id;
          return <Pressable key={choice.id || 'unassigned'} disabled={busy || selected} accessibilityRole="button" accessibilityState={{ selected, disabled: busy || selected }} accessibilityLabel={`${bot.name} · ${choice.label}`} onPress={() => void assign(bot.id, choice.id)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: selected ? C.paper : C.field, opacity: busy ? 0.55 : 1 }}>
            <Text style={{ color: selected ? C.bg : C.text2, fontSize: 12 }}>{choice.label}</Text>
          </Pressable>;
        })}
      </View>
    </Card>) : <Hint>{t('还没有可分配的智能体。')}</Hint>}
    {!!error && <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text>}
  </ScrollView></Page>;
}