import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { t, useTranslation } from '../i18n';
import { Page } from '../components/Page';
import { Bloub } from '../components/Bloub';
import { ChevronIcon } from '../components/Icons';
import { ServerModelPicker } from '../components/ServerModelPicker';
import { Hint, PrimaryButton } from '../components/UI';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';

export function ModelsScreen() {
  const { styles } = useStyles();
  useTranslation();
  const { bots, modelPicks, modelOptions, connection } = useStore();
  const navigation = useAppNavigation();
  const [selected, setSelected] = useState('');
  const bot = bots.find(b => b.id === selected);
  return (
    <Page title={t('模型')}>
      {connection.status !== 'connected' ? (
        <View style={styles.emptyWrap}>
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{t('智能体的模型')}</Text>
            <Hint>{t('连接服务器后，可为每个智能体选择模型。手机不需要填写模型 API Key。')}</Hint>
            <View style={styles.emptyAction}>
              <PrimaryButton label={t('连接服务器')} onPress={() => navigation.navigate('Connection')} />
            </View>
          </View>
        </View>
      ) : bot ? (
        <ServerModelPicker key={bot.id} botId={bot.id} onChangeBot={() => setSelected('')} />
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={styles.title}>{t('智能体的模型')}</Text>
          <Text style={styles.hint}>{t('为每个智能体选择合适的模型')}</Text>
          <View style={styles.list}>{bots.map((b, index) => (
            <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={b.name}
              style={({ pressed }) => [styles.row, index > 0 && styles.line, pressed && styles.pressed]} onPress={() => setSelected(b.id)}>
              <Bloub shape={b.shape} color={b.color} size={32} />
              <View style={styles.copy}><Text style={styles.name}>{b.name}</Text>
                <Text style={styles.meta}>{modelPicks[b.id]?.model || modelOptions[b.id]?.current || t('跟随服务器')}</Text>
              </View>
              <ChevronIcon size={12} />
            </Pressable>
          ))}</View>
          <Text style={styles.hint}>{t('下一条消息生效 · 密钥由服务器管理')}</Text>
        </ScrollView>
      )}
    </Page>
  );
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
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyAction: { marginTop: 8 },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 32, gap: 10 },
  title: { color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3, marginTop: 4 },
  hint: { color: C.text2, fontSize: 13, lineHeight: 20 },
  list: {
    backgroundColor: C.cardRaised,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    marginVertical: 10,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 15, paddingVertical: 13 },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  name: { color: C.text, fontSize: 15, fontWeight: '600' },
  meta: { color: C.text2, fontSize: 12.5, lineHeight: 18 },
  pressed: { opacity: 0.72 },
}), false);
