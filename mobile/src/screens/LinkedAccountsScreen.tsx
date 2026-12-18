import { useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../nav';
import type { LinkedAccount, LinkedMessage, LinkedProvider } from '../api';
import { Page } from '../components/Page';
import { Card, ConfirmBlock, Field, Hint, PrimaryButton, Row, SectionLabel, Segmented } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { themedStyles } from '../theme';

export function LinkedAccountsScreen({route}: NativeStackScreenProps<RootStackParamList, 'LinkedAccounts'>) {
  useTranslation();
  const { styles } = useStyles();
  const { connection } = useStore();
  const focused = useIsFocused();
  const accountId = route.params?.accountId;
  return (
    <Page title={t('Cue / Muse 账号')}>
      {connection.status !== 'connected' ? (
        <View style={styles.emptyWrap}>
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{t('Cue / Muse 账号')}</Text>
            <Hint>{t('请先连接服务器。')}</Hint>
          </View>
        </View>
      ) : focused && <AccountManager key={`${connection.url}:${accountId || ''}`} url={connection.url} accountId={accountId} />}
    </Page>
  );
}

function AccountManager({url, accountId}: {url: string; accountId?: string}) {
  const { withLinkedAccounts } = useStore();
  const { styles, C } = useStyles();
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [selected, setSelected] = useState(accountId || '');
  const [provider, setProvider] = useState<LinkedProvider>('cue');
  const [name, setName] = useState('');
  const [credential, setCredential] = useState<{id: string; token: string; schemaUrl?: string} | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const locked = useRef(false);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await withLinkedAccounts(api => api.list());
        if (current) {
          setAccounts(result.accounts);
          setCredential(previous => previous && result.accounts.some(row => row.id === previous.id && row.connected) ? null : previous);
        }
      } catch (failure) { if (current) setError(String(failure)); }
      if (current) timer = setTimeout(load, 10000);
    }
    void load();
    return () => { current = false; clearTimeout(timer); };
  }, [revision, withLinkedAccounts]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') setShowToken(false); });
    return () => sub.remove();
  }, []);

  async function create() {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const result = await withLinkedAccounts(api => api.create(provider, name.trim()));
      setCredential(result); setSelected(result.id); setShowToken(false); setName(''); refresh();
    } catch (failure) { setError(String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }

  const account = accounts.find(row => row.id === selected);
  return <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
    {!(accountId && account) && <>
    <Hint>{t('每个绑定对应你自己的一个外部 Bot。模型由 Cue 或 Muse 决定，Hermes 不会替换。')}</Hint>
    <Hint>{t('连接后，此账号可与本主机的其他绑定和已开启跨空间通信的 Hermes 智能体互发消息。')}</Hint>
    <Card>
      <View style={styles.formPad}>
        <Segmented options={[{id: 'cue', label: 'Cue'}, {id: 'muse', label: 'Muse'}]} value={provider} onChange={setProvider} />
        <Field label={t('账号备注')} value={name} onChange={setName} />
      </View>
    </Card>
    <PrimaryButton label={t('创建绑定')} disabled={busy || !name.trim() || name.trim().length > 80} onPress={create} />
    {credential && credential.id === selected && !account?.connected ? (
      <Card>
        <View style={styles.credBox}>
          <Hint>{t('在对应账号内添加自定义 API 连接器，导入下方 OpenAPI 地址，将绑定密钥存为 Bearer 凭据，然后执行 connectAccount。地址必须能从该账号通过 HTTPS 访问。')}</Hint>
          {credential.schemaUrl || /^https:\/\//i.test(url)
            ? <Text selectable style={styles.codeBox}>{credential.schemaUrl || `${url.replace(/\/+$/, '')}/v1/connector/openapi.json`}</Text>
            : <Hint>{t('尚无 HTTPS 连接器地址。请在桥接主机配置 HERMES_BRIDGE_CONNECTOR_ORIGIN 后重新创建绑定。')}</Hint>}
          <PrimaryButton tone="quiet" label={showToken ? t('隐藏密钥') : t('显示绑定密钥')} onPress={() => setShowToken(!showToken)} />
          {showToken && <Text selectable style={styles.codeBox}>{credential.token}</Text>}
          <Hint>{t('密钥仅本次可见。请勿发送到聊天中；遗失可解绑后重建。')}</Hint>
        </View>
      </Card>
    ) : null}
    <SectionLabel>{t('已创建的绑定')}</SectionLabel>
    <Card>
      {accounts.map((row, index) => (
        <Row
          key={row.id}
          name={`${row.name} · ${row.provider === 'cue' ? 'Cue' : 'Muse'}`}
          meta={`${row.id.slice(-6)} · ${row.connected ? t('已连接') : t('等待账号连接')}`}
          line={index > 0}
          value={row.connected ? '●' : undefined}
          valueColor={row.connected ? C.green : undefined}
          onPress={() => { setSelected(row.id); setShowToken(false); }}
        />
      ))}
    </Card>
    <PrimaryButton label={t('刷新')} tone="quiet" onPress={() => { setError(''); refresh(); }} />
    </>}
    {error ? <View style={styles.errorBanner}><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text></View> : null}
    {account && <AccountChat key={account.id} account={account} accounts={accounts} onRemoved={() => { setCredential(null); setSelected(''); refresh(); }} />}
  </ScrollView>;
}

function AccountChat({account, accounts, onRemoved}: {account: LinkedAccount; accounts: LinkedAccount[]; onRemoved: () => void}) {
  const { withLinkedAccounts } = useStore();
  const { styles } = useStyles();
  const [messages, setMessages] = useState<LinkedMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [department, setDepartment] = useState(account.department || '');
  const locked = useRef(false);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await withLinkedAccounts(api => api.history(account.id));
        if (current) setMessages(result.messages);
      } catch (failure) { if (current) setError(String(failure)); }
      if (current) timer = setTimeout(load, 5000);
    }
    void load();
    return () => { current = false; clearTimeout(timer); };
  }, [account.id, revision, withLinkedAccounts]);

  async function act(remove: boolean) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (remove) { await withLinkedAccounts(api => api.remove(account.id)); onRemoved(); }
      else { await withLinkedAccounts(api => api.send(account.id, draft)); setDraft(''); setRevision(value => value + 1); }
    } catch (failure) { setError(String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }

  async function saveDepartment() {
    if (locked.current || department.trim() === (account.department || '')) return;
    locked.current = true; setBusy(true); setError('');
    try { await withLinkedAccounts(api => api.updateDepartment(account.id, department.trim())); setRevision(value => value + 1); }
    catch (failure) { setError(String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }

  const label = (id: string) => id === 'owner' ? t('你') : accounts.find(row => row.id === id)?.name || id;
  return <>
    <SectionLabel>{account.name}</SectionLabel>
    <Card>
      <View style={styles.formPad}>
        <Field label={t('部门 / 分组')} value={department} onChange={setDepartment} editable={!busy} />
      </View>
    </Card>
    <PrimaryButton tone="quiet" label={t('保存部门')} disabled={busy || department.trim() === (account.department || '')} onPress={() => void saveDepartment()} />
    {messages.map(row => <Card key={row.id}><View style={styles.msgCard}>
      <View style={styles.msgRoutePill}>
        <Text style={styles.msgRouteText}>{label(row.sender)} → {label(row.recipient)}</Text>
      </View>
      <Text selectable style={styles.msgText}>{row.message}</Text>
    </View></Card>)}
    {account.connected ? <>
      <Card>
        <View style={styles.formPad}>
          <Field label={t('发给此账号')} value={draft} onChange={setDraft} editable={!busy} />
        </View>
      </Card>
      <PrimaryButton label={t('发送')} disabled={busy || !draft.trim() || draft.length > 4000} onPress={() => act(false)} />
      <Hint>{t('消息进入账号收件箱，由对应平台的连接器读取；入队不代表已回复。')}</Hint>
    </> : <Hint>{t('等待账号连接')}</Hint>}
    {confirm ? <ConfirmBlock title={t('解除绑定')} message={t('该密钥立即失效，相关桥接消息将被删除。平台账号不受影响。')} confirmLabel={t('解除绑定')} busy={busy} onCancel={() => setConfirm(false)} onConfirm={() => act(true)} />
      : <PrimaryButton label={t('解除绑定')} tone="quiet" disabled={busy} onPress={() => setConfirm(true)} />}
    {error ? <View style={styles.errorBanner}><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text></View> : null}
  </>;
}

const useStyles = themedStyles(({ C }) => ({
  emptyWrap: { flex: 1, padding: 16, justifyContent: 'center' },
  emptyCard: {
    borderRadius: 18,
    padding: 20,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    gap: 8,
  },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 32, gap: 12 },
  formPad: { padding: 14, gap: 10 },
  credBox: { padding: 14, gap: 10 },
  codeBox: {
    color: C.text,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 12.5,
    lineHeight: 18,
    fontFamily: 'Menlo',
  },
  msgCard: { padding: 14, gap: 8 },
  msgRoutePill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  msgRouteText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  msgText: { color: C.text, fontSize: 14.5, lineHeight: 21 },
  errorBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
  },
  errorText: { color: C.red, fontSize: 12.5, lineHeight: 18 },
}), false);
