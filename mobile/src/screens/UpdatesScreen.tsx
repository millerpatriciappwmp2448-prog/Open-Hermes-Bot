import { ScrollView, Text, View } from 'react-native';
import appConfig from '../../app.json';
import { Page } from '../components/Page';
import { Card, Hint, Row, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';

export function UpdatesScreen() {
  const { styles } = useStyles();
  useTranslation();
  return (
    <Page title={t('更新')}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>Hermes Bot</Text>
          <View style={styles.versionPill}>
            <Text style={styles.versionPillText}>v{appConfig.expo.version} · Build {appConfig.expo.ios.buildNumber}</Text>
          </View>
        </View>
        <SectionLabel>{t('当前应用')}</SectionLabel>
        <Card>
          <Row name={t('版本')} value={`${appConfig.expo.version} (${appConfig.expo.ios.buildNumber})`} chevron={false} />
          <View style={styles.line} />
          <Row name={t('更新方式')} value={t('手动')} chevron={false} />
        </Card>
        <Hint>{t('通过巨魔导入新版 IPA，覆盖安装即可更新。')}</Hint>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 28 },
  heroCard: {
    borderRadius: 16,
    paddingVertical: 18,
    paddingHorizontal: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  heroTitle: { color: C.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  versionPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  versionPillText: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  line: { height: 1, backgroundColor: C.hairline },
}));
