import { useEffect, useState } from 'react';
import { Linking, ScrollView, Switch, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { t, useTranslation } from '../i18n';
import { Page } from '../components/Page';
import { Card, Hint, Row, SectionLabel } from '../components/UI';
import { themedStyles } from '../theme';

export const VOICE_AUTO_SEND_KEY = 'hermes.mobile.voice-auto-send';

/**
 * Dictation uses the iPhone's own speech recognition. By default words land in
 * the message box first, or the user can opt into auto-sending after dictation.
 */
export function VoiceScreen() {
  const { styles, C } = useStyles();
  const { language } = useTranslation();
  const [autoSend, setAutoSend] = useState(false);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(VOICE_AUTO_SEND_KEY)
      .then(raw => { if (active) setAutoSend(raw === '1'); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  function toggleAutoSend(next: boolean) {
    setAutoSend(next);
    void SecureStore.setItemAsync(VOICE_AUTO_SEND_KEY, next ? '1' : '0').catch(() => undefined);
  }

  return (
    <Page title={t('语音')}>
      <ScrollView contentContainerStyle={styles.body}>
        <SectionLabel>{t('语音输入')}</SectionLabel>
        <Card>
          <Row name={t('识别方式')} value={t('iPhone 语音识别')} chevron={false} />
          <Row name={t('语言')} value={language === 'zh' ? '简体中文' : 'English'} line chevron={false} />
          <View style={styles.switchRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.switchTitle}>{t('识别完成后自动发送')}</Text>
              <Text style={styles.switchMeta}>{t('适合连续语音对话；关闭时会先填入输入框确认。')}</Text>
            </View>
            <Switch
              accessibilityLabel={t('识别完成后自动发送')}
              value={autoSend}
              onValueChange={toggleAutoSend}
              trackColor={{ false: C.line, true: C.green }}
            />
          </View>
          <Row
            name={t('权限')}
            meta={t('麦克风与语音识别')}
            line
            onPress={() => { Linking.openSettings().catch(() => undefined); }}
          />
        </Card>
        <Hint>{t('开启“朗读回复”（位于每个智能体的会话详情 → 高级）后，可实现连续听写 + 语音播报。')}</Hint>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 28 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  switchTitle: { color: C.text, fontSize: 13, fontWeight: '500' },
  switchMeta: { color: INK.quiet, fontSize: 11, lineHeight: 15 },
}));
