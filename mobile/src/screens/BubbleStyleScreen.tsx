import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { t, useTranslation } from '../i18n';
import { Page } from '../components/Page';
import { CheckIcon, SparklesIcon } from '../components/Icons';
import { SpringPressable } from '../components/SpringPressable';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { themedStyles } from '../theme';
import {
  CHAT_BUBBLE_STYLES,
  resolveBubbleVisual,
  useBubbleStyle,
  type ChatBubbleStyle,
} from '../bubbleStyleStore';

export function bubbleStyleDisplayName(styleId: ChatBubbleStyle): string {
  switch (styleId) {
    case 'classic': return t('经典云朵');
    case 'glass': return t('液态玻璃');
    case 'porcelain': return t('暖瓷细线');
    case 'editorial': return t('书卷色条');
    case 'cobalt': return t('晴空蓝调');
  }
}

function bubbleStyleDescription(styleId: ChatBubbleStyle): string {
  switch (styleId) {
    case 'classic': return t('圆润柔和的原生对话气泡，自动适配当前主题');
    case 'glass': return t('清透琉璃磨砂质感配高光描边，悬浮轻盈');
    case 'porcelain': return t('建筑感方润圆角配细线边框与鸢尾紫回复');
    case 'editorial': return t('左侧强调色轨与纸感底纹，长文阅读更清晰');
    case 'cobalt': return t('澄澈蔚蓝对话胶囊配云白浅蓝接收气泡');
  }
}

export function BubbleStyleScreen() {
  useTranslation();
  const { styles, C, INK, T, atmosphere, scheme } = useStyles();
  const { bubbleStyle, setBubbleStyle } = useBubbleStyle();
  const palette = { C, INK, T, atmosphere };
  const liveVisual = resolveBubbleVisual(bubbleStyle, palette, scheme);

  return (
    <Page title={t('气泡')}>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>{t('选择聊天对话气泡')}</Text>
        <Text style={styles.description}>{t('不同材质与圆角比例会实时作用于所有单聊与群组对话。')}</Text>

        {/* Live stage preview over the active theme backdrop */}
        <View testID="bubble-live-stage" style={styles.liveStage}>
          <ThemeBackdrop intensity={1.08} />
          <View style={styles.liveStageHeader}>
            <View style={styles.liveStageDot} />
            <Text style={styles.liveStageLabel}>{t('实时预览 · {0}', { 0: bubbleStyleDisplayName(bubbleStyle) })}</Text>
          </View>
          <View style={styles.liveConversation}>
            <View style={[styles.liveBubbleBase, styles.liveBotPos, liveVisual.botContainer]}>
              <Text style={[styles.liveText, { color: liveVisual.botTextColor }]}>
                {t('晚上好！今天的日程和灵感都整理好了，随时可以开始。')}
              </Text>
            </View>
            <View style={[styles.liveBubbleBase, styles.liveUserPos, liveVisual.userContainer]}>
              <Text style={[styles.liveText, { color: liveVisual.userTextColor }]}>
                {t('太好了，先帮我看看重点待办吧')}
              </Text>
            </View>
            <View style={[styles.liveBubbleBase, styles.liveBotPos, liveVisual.botContainer]}>
              <Text style={[styles.liveText, { color: liveVisual.botTextColor }]}>
                {t('已为你排好优先级，第一项是审阅新的界面设计方案。')}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <SparklesIcon size={13} color={C.green} />
          <Text style={styles.sectionTitle}>{t('精选气泡样式')}</Text>
        </View>

        <View style={styles.list}>
          {CHAT_BUBBLE_STYLES.map(id => {
            const selected = bubbleStyle === id;
            const visual = resolveBubbleVisual(id, palette, scheme);
            return (
              <SpringPressable
                key={id}
                haptic
                scaleTo={0.982}
                testID={`bubble-style-card-${id}`}
                accessibilityRole="radio"
                accessibilityLabel={bubbleStyleDisplayName(id)}
                aria-checked={selected}
                onPress={() => { void setBubbleStyle(id); }}
                style={[styles.card, selected && styles.cardSelected]}
              >
                <View style={styles.miniStage} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                  <ThemeBackdrop intensity={0.9} />
                  <View style={[styles.miniBubbleBot, visual.botContainer]}>
                    <View style={[styles.miniLineLong, { backgroundColor: visual.botTextColor, opacity: 0.65 }]} />
                    <View style={[styles.miniLineShort, { backgroundColor: visual.botTextColor, opacity: 0.38 }]} />
                  </View>
                  <View style={[styles.miniBubbleUser, visual.userContainer]}>
                    <View style={[styles.miniLineMed, { backgroundColor: visual.userTextColor, opacity: 0.88 }]} />
                  </View>
                </View>

                <View style={styles.cardCopy}>
                  <Text style={styles.cardTitle}>{bubbleStyleDisplayName(id)}</Text>
                  <Text style={styles.cardDesc} numberOfLines={2}>{bubbleStyleDescription(id)}</Text>
                </View>

                <View style={[styles.radio, selected && styles.radioChecked]}>
                  {selected ? <CheckIcon size={10} color={C.bg} /> : null}
                </View>
              </SpringPressable>
            );
          })}
        </View>

        <Text style={styles.note}>{t('气泡样式会保存在本机，可与任意外观主题自由搭配。')}</Text>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, atmosphere }) => ({
  body: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 38, gap: 12 },
  title: { color: C.text, fontSize: 22, fontWeight: '700', lineHeight: 30, letterSpacing: -0.3 },
  description: { color: C.text2, fontSize: 13.5, lineHeight: 20, marginBottom: 4 },
  liveStage: {
    overflow: 'hidden',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    backgroundColor: C.bg,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 12,
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  liveStageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveStageDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: C.green,
  },
  liveStageLabel: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  liveConversation: {
    gap: 9,
  },
  liveBubbleBase: {
    maxWidth: '84%',
    paddingVertical: 10,
    paddingHorizontal: 13,
  },
  liveBotPos: {
    alignSelf: 'flex-start',
  },
  liveUserPos: {
    alignSelf: 'flex-end',
  },
  liveText: {
    fontSize: 14,
    lineHeight: 20,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  list: {
    gap: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 11,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  cardSelected: {
    borderWidth: 1.5,
    borderColor: C.paper,
    shadowOpacity: 0.11,
  },
  miniStage: {
    width: 90,
    height: 64,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: C.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 8,
    paddingVertical: 8,
    justifyContent: 'center',
    gap: 6,
  },
  miniBubbleBot: {
    alignSelf: 'flex-start',
    width: 54,
    paddingHorizontal: 7,
    paddingVertical: 5,
    gap: 3,
  },
  miniBubbleUser: {
    alignSelf: 'flex-end',
    width: 44,
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  miniLineLong: {
    height: 3.5,
    borderRadius: 2,
    width: '92%',
  },
  miniLineMed: {
    height: 3.5,
    borderRadius: 2,
    width: '80%',
  },
  miniLineShort: {
    height: 3.5,
    borderRadius: 2,
    width: '60%',
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  cardTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  cardDesc: {
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  radio: {
    width: 21,
    height: 21,
    borderRadius: 10.5,
    borderWidth: 1.5,
    borderColor: C.strongBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioChecked: {
    borderColor: C.paper,
    backgroundColor: C.paper,
  },
  note: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 4,
  },
}), false);
