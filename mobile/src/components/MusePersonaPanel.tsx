import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { isNativeAccountConnected, readNativeAccountDirectory } from '../nativeAgents';
import {
  MAX_MUSE_PERSONA_CHARS,
  MUSE_PERSONA_FILES,
  MUSE_PERSONA_META,
  readMusePersonaFiles,
  saveMusePersonaFile,
  syncMusePersonaAcrossAccounts,
  type MusePersonaFileName,
} from '../musePersona';
import { themedStyles } from '../theme';
import { RefreshIcon, ShieldIcon } from './Icons';

export function MusePersonaPanel({
  accountId,
  initialExpanded = false,
}: {
  accountId: string;
  initialExpanded?: boolean;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const [expanded, setExpanded] = useState(initialExpanded);
  const [activeFile, setActiveFile] = useState<MusePersonaFileName>('SOUL.md');
  const [filesMap, setFilesMap] = useState<Record<MusePersonaFileName, string>>({
    'SOUL.md': '',
    'IDENTITY.md': '',
    'AGENTS.md': '',
    'USER.md': '',
    'MEMORY.md': '',
  });
  const [savedMap, setSavedMap] = useState<Record<MusePersonaFileName, string>>({
    'SOUL.md': '',
    'IDENTITY.md': '',
    'AGENTS.md': '',
    'USER.md': '',
    'MEMORY.md': '',
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [connectedMuseIds, setConnectedMuseIds] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (initialExpanded) setExpanded(true);
  }, [initialExpanded]);

  const loadFiles = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const [loaded, dir] = await Promise.all([
        readMusePersonaFiles(accountId),
        readNativeAccountDirectory().catch(() => []),
      ]);
      setFilesMap(loaded);
      setSavedMap(loaded);
      const ids = dir
        .filter(row => row.provider === 'muse' && isNativeAccountConnected(row))
        .map(row => row.accountId);
      setConnectedMuseIds(ids.length ? ids : [accountId]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('读取 VM 灵魂文件失败。'));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (expanded && accountId) {
      void loadFiles();
    }
  }, [expanded, accountId, loadFiles]);

  const activeText = filesMap[activeFile] || '';
  const meta = MUSE_PERSONA_META[activeFile];
  const isDirty = activeText !== (savedMap[activeFile] || '');

  const handleSave = async () => {
    if (saving || syncingAll || !accountId) return;
    setSaving(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await saveMusePersonaFile(accountId, activeFile, activeText, {
        backup: true,
        existingContent: savedMap[activeFile] || '',
      });
      setSavedMap(curr => ({ ...curr, [activeFile]: activeText }));
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setStatusMsg(
        res.backupPath
          ? t('已保存 {0}，旧版已自动备份至 {1}', { '0': activeFile, '1': res.backupPath })
          : t('已保存 {0}', { '0': activeFile }),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('保存灵魂文件失败。'));
    } finally {
      setSaving(false);
    }
  };

  const handleSyncAll = async () => {
    if (saving || syncingAll || (activeFile !== 'USER.md' && activeFile !== 'AGENTS.md')) return;
    const targets = connectedMuseIds.length ? connectedMuseIds : [accountId];
    setSyncingAll(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await syncMusePersonaAcrossAccounts(targets, activeFile, activeText, { backup: true });
      setSavedMap(curr => ({ ...curr, [activeFile]: activeText }));
      if (res.failedAccountIds.length === 0) {
        setStatusMsg(t('已将 {0} 同步写入全部 {1} 个已连接 Muse 账号（均已自动备份）。', {
          '0': activeFile,
          '1': String(res.syncedAccountIds.length),
        }));
      } else {
        setStatusMsg(t('已同步 {0} 个账号，{1} 个失败。', {
          '0': String(res.syncedAccountIds.length),
          '1': String(res.failedAccountIds.length),
        }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('多账号同步失败。'));
    } finally {
      setSyncingAll(false);
    }
  };

  return (
    <View style={styles.card} testID="muse-persona-panel">
      <Pressable
        testID="muse-persona-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          setExpanded(v => !v);
        }}
        style={styles.headerRow}
      >
        <View style={styles.headerIcon}>
          <ShieldIcon size={15} color="#7c3aed" />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title}>{t('灵魂与档案（5 件套直写）')}</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {t('直连读写 SOUL / IDENTITY / AGENTS / USER / MEMORY')}
          </Text>
        </View>
        <View style={styles.toggleBadge}>
          <Text style={styles.toggleBadgeText}>{expanded ? t('收起') : t('编辑')}</Text>
        </View>
      </Pressable>

      {expanded ? (
        <View style={styles.body}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
            {MUSE_PERSONA_FILES.map(fname => {
              const selected = fname === activeFile;
              const dirty = (filesMap[fname] || '') !== (savedMap[fname] || '');
              return (
                <Pressable
                  key={fname}
                  testID={`muse-persona-tab-${fname}`}
                  onPress={() => {
                    setActiveFile(fname);
                    setStatusMsg('');
                    setErrorMsg('');
                  }}
                  style={[styles.fileTab, selected && styles.fileTabOn]}
                >
                  <Text style={[styles.fileTabText, selected && styles.fileTabTextOn]}>
                    {fname}{dirty ? ' •' : ''}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.metaRow}>
            <Text style={styles.metaText} numberOfLines={2}>
              {t(meta.label)} · {t(meta.desc)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('刷新灵魂文件')}
              disabled={loading}
              onPress={() => void loadFiles()}
              style={({ pressed }) => [styles.reloadBtn, pressed && { opacity: 0.7 }]}
            >
              {loading ? <ActivityIndicator size="small" color={C.text2} /> : <RefreshIcon size={13} color={C.text2} />}
            </Pressable>
          </View>

          <TextInput
            testID="muse-persona-editor"
            value={activeText}
            onChangeText={val => setFilesMap(curr => ({ ...curr, [activeFile]: val }))}
            multiline
            textAlignVertical="top"
            editable={!loading && !saving && !syncingAll}
            placeholder={t('在此编辑 {0} 内容，支持 Markdown…', { '0': activeFile })}
            placeholderTextColor={INK.meta}
            style={styles.editor}
          />

          <View style={styles.footerMeta}>
            <Text style={styles.charCount}>
              {activeText.length} / {MAX_MUSE_PERSONA_CHARS}
            </Text>
            {isDirty ? <Text style={styles.dirtyHint}>{t('有未保存更改')}</Text> : null}
          </View>

          {errorMsg ? <Text style={styles.errText}>{errorMsg}</Text> : null}
          {statusMsg ? <Text style={styles.okText}>{statusMsg}</Text> : null}

          <View style={styles.btnRow}>
            <Pressable
              testID="muse-persona-save"
              disabled={saving || syncingAll || loading}
              onPress={() => void handleSave()}
              style={({ pressed }) => [
                styles.saveBtn,
                (saving || syncingAll || loading) && { opacity: 0.55 },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={styles.saveBtnText}>
                {saving ? t('正在保存并备份…') : t('保存并自动备份')}
              </Text>
            </Pressable>

            {(activeFile === 'USER.md' || activeFile === 'AGENTS.md') && connectedMuseIds.length > 1 ? (
              <Pressable
                testID="muse-persona-sync-all"
                disabled={saving || syncingAll || loading}
                onPress={() => void handleSyncAll()}
                style={({ pressed }) => [
                  styles.syncBtn,
                  (saving || syncingAll || loading) && { opacity: 0.55 },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={styles.syncBtnText}>
                  {syncingAll
                    ? t('同步中…')
                    : t('同步到全部已连接 Muse（{0}）', { '0': String(connectedMuseIds.length) })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C }) => ({
  card: {
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  headerIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(124,58,237,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  subtitle: {
    color: C.text2,
    fontSize: 11.5,
  },
  toggleBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  toggleBadgeText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  body: {
    borderTopWidth: 0.5,
    borderTopColor: C.line,
    padding: 12,
    gap: 9,
  },
  tabRow: {
    gap: 6,
  },
  fileTab: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  fileTabOn: {
    backgroundColor: '#7c3aed',
    borderColor: '#7c3aed',
  },
  fileTabText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  fileTabTextOn: {
    color: '#ffffff',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaText: {
    flex: 1,
    color: C.text2,
    fontSize: 11.5,
    lineHeight: 16,
  },
  reloadBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editor: {
    minHeight: 145,
    maxHeight: 240,
    borderRadius: 11,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: C.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  footerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  charCount: {
    color: C.text2,
    fontSize: 11,
  },
  dirtyHint: {
    color: '#d97706',
    fontSize: 11,
    fontWeight: '600',
  },
  errText: {
    color: C.red,
    fontSize: 11.5,
    lineHeight: 16,
  },
  okText: {
    color: '#059669',
    fontSize: 11.5,
    lineHeight: 16,
  },
  btnRow: {
    gap: 7,
  },
  saveBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#7c3aed',
  },
  saveBtnText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '600',
  },
  syncBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8.5,
    borderRadius: 10,
    backgroundColor: 'rgba(124,58,237,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(124,58,237,0.28)',
  },
  syncBtnText: {
    color: '#7c3aed',
    fontSize: 12,
    fontWeight: '600',
  },
}));
