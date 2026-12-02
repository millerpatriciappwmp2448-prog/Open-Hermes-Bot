import { t, useTranslation } from "../i18n";
import { Pressable, Text, View } from 'react-native';
import { Bloub } from './Bloub';
import { PlusIcon } from './Icons';
import { themedStyles } from '../theme';

/**
 * The first run: the host is there, the bots are not. One face, one
 * sentence, and the one button that makes the app worth opening.
 */
export function FirstRunBody({
  onCreate,
  onSetup,
  onOpenCue,
  onOpenMuse,
  onOpenAccounts,
}: {
  onCreate: () => void;
  onSetup?: () => void;
  onOpenCue?: () => void;
  onOpenMuse?: () => void;
  onOpenAccounts?: () => void;
}) {
  const { styles, INK } = useStyles();
  useTranslation();
  return (
    <View testID="grok-firstrun" style={styles.body}>
      <Bloub shape="cercle" color="#8b5cf6" size={82} animated />
      <Text style={styles.title}>{t("你的随身 AI 团队")}</Text>
      <Text style={styles.copy}>
        {t("选一个平台在手机独立登录，或连接 Hermes 服务器创建专属智能体。")}
      </Text>
      {onOpenCue || onOpenMuse ? (
        <View style={styles.platformGrid}>
          {onOpenCue ? (
            <Pressable testID="firstrun-cue" accessibilityRole="button" style={({ pressed }) => [styles.platformCard, pressed && { opacity: 0.7 }]} onPress={onOpenCue}>
              <View style={styles.cardTop}>
                <View style={[styles.emblem, { backgroundColor: '#8b5cf622' }]}><Text style={[styles.emblemText, { color: '#9b87f5' }]}>C</Text></View>
                <View style={[styles.tag, { backgroundColor: '#8b5cf622' }]}><Text style={[styles.tagText, { color: '#9b87f5' }]}>{t('独立')}</Text></View>
              </View>
              <Text style={styles.cardTitle}>Cue (Manus)</Text>
              <Text style={styles.cardSub} numberOfLines={1}>{t('直连登录或导入凭据')}</Text>
            </Pressable>
          ) : null}
          {onOpenMuse ? (
            <Pressable testID="firstrun-muse" accessibilityRole="button" style={({ pressed }) => [styles.platformCard, pressed && { opacity: 0.7 }]} onPress={onOpenMuse}>
              <View style={styles.cardTop}>
                <View style={[styles.emblem, { backgroundColor: '#2563eb22' }]}><Text style={[styles.emblemText, { color: '#5796ff' }]}>M</Text></View>
                <View style={[styles.tag, { backgroundColor: '#2563eb22' }]}><Text style={[styles.tagText, { color: '#5796ff' }]}>{t('独立')}</Text></View>
              </View>
              <Text style={styles.cardTitle}>Meta Muse</Text>
              <Text style={styles.cardSub} numberOfLines={1}>{t('隔离分区原生直连')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Pressable style={styles.primary} onPress={onCreate}>
        <PlusIcon size={15} color={INK.onPaper} />
        <Text style={styles.primaryText}>{t("创建智能体")}</Text>
      </Pressable>
      <View style={styles.links}>
        {onOpenAccounts ? (
          <Pressable onPress={onOpenAccounts} accessibilityRole="button">
            <Text style={styles.link}>{t("打开账号中心")}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onSetup} accessibilityRole="button" disabled={!onSetup}>
          <Text style={[styles.link, !onSetup && styles.linkOff]}>{t("重新运行初始设置")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingBottom: 30,
  },
  title: { marginTop: 15, color: C.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.5 },
  copy: {
    maxWidth: 270,
    marginTop: 6,
    marginBottom: 18,
    color: INK.quiet2,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  platformGrid: { width: '100%', maxWidth: 340, flexDirection: 'row', gap: 10, marginBottom: 14 },
  platformCard: {
    flex: 1,
    padding: 12,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    gap: 6,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  emblem: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  emblemText: { fontSize: 15, fontWeight: '800' },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 99 },
  tagText: { fontSize: 9.5, fontWeight: '700' },
  cardTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  cardSub: { color: INK.quiet, fontSize: 10.5 },
  primary: {
    width: '100%',
    maxWidth: 340,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  primaryText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },
  links: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 14 },
  link: { color: INK.quiet, fontSize: 11.5 },
  linkOff: { opacity: 0.5 },
}));
