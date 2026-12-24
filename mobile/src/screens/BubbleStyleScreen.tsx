import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { t, useTranslation } from '../i18n';
import { Page } from '../components/Page';
import { ChatBubbleFrame } from '../components/ChatBubbleFrame';
import { CheckIcon } from '../components/Icons';
import { SpringPressable } from '../components/SpringPressable';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { themedStyles } from '../theme';
import {
  CHAT_BUBBLE_STYLES,
  resolveBubbleTheme,
  useBubbleStyle,
  type ChatBubbleStyle,
} from '../bubbleStyleStore';

export function bubbleStyleDisplayName(styleId: ChatBubbleStyle): string {
  switch (styleId) {
    case 'sakura': return t('绯樱花瓣');
    case 'starlight': return t('星月鎏金');
    case 'celadon': return t('青瓷山岚');
    case 'pet': return t('奶霜萌宠');
    case 'aurora': return t('极光冰晶');
    case 'sunset': return t('落日橘海');
  }
}

export function BubbleStyleScreen() {
  useTranslation();
  const { styles, C, INK, T, atmosphere, scheme } = useStyles();
  const { bubbleStyle, setBubbleStyle } = useBubbleStyle();
  const palette = { C, INK, T, atmosphere };
  const liveTheme = resolveBubbleTheme(bubbleStyle, palette, scheme);

  return (
    <Page title={t('气泡')}>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Live stage preview over the active theme backdrop */}
        <View testID="bubble-live-stage" style={styles.liveStage}>
          <ThemeBackdrop intensity={1.08} />
          <View style={styles.liveStageHeader}>
            <View style={styles.liveStageDot} />
            <Text style={styles.liveStageLabel}>{bubbleStyleDisplayName(bubbleStyle)}</Text>
          </View>
          <View style={styles.liveConversation}>
            <View style={styles.liveBotRow}>
              <ChatBubbleFrame
                styleId={bubbleStyle}
                surface={liveTheme.bot}
                mine={false}
                extraStyle={styles.liveBubbleMax}
              >
                <Text style={[styles.liveText, { color: liveTheme.bot.textColor }]}>
                  {t('晚上好！今天的日程和灵感都整理好了，随时可以开始。')}
                </Text>
              </ChatBubbleFrame>
            </View>
            <View style={styles.liveUserRow}>
              <ChatBubbleFrame
                styleId={bubbleStyle}
                surface={liveTheme.user}
                mine
                extraStyle={styles.liveBubbleMax}
              >
                <Text style={[styles.liveText, { color: liveTheme.user.textColor }]}>
                  {t('太好了，先帮我看看重点待办吧')}
                </Text>
              </ChatBubbleFrame>
            </View>
          </View>
        </View>

        <View style={styles.grid}>
          {Array.from({ length: Math.ceil(CHAT_BUBBLE_STYLES.length / 2) }, (_, rowIdx) => {
            const pair = CHAT_BUBBLE_STYLES.slice(rowIdx * 2, rowIdx * 2 + 2);
            return (
              <View key={`bubble-row-${rowIdx}`} style={styles.gridRow}>
                {pair.map(id => {
                  const selected = bubbleStyle === id;
                  const itemTheme = resolveBubbleTheme(id, palette, scheme);
                  return (
                    <SpringPressable
                      key={id}
                      haptic
                      scaleTo={0.97}
                      testID={`bubble-style-card-${id}`}
                      accessibilityRole="radio"
                      accessibilityLabel={bubbleStyleDisplayName(id)}
                      aria-checked={selected}
                      onPress={() => { void setBubbleStyle(id); }}
                      style={[styles.card, selected && styles.cardSelected]}
                    >
                      <View style={styles.miniStage} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                        <ThemeBackdrop intensity={0.95} />
                        <View style={styles.miniBotRow}>
                          <ChatBubbleFrame
                            styleId={id}
                            surface={itemTheme.bot}
                            mine={false}
                            compact
                            extraStyle={styles.miniBotFrame}
                          >
                            <View style={[styles.miniLineLong, { backgroundColor: itemTheme.bot.textColor, opacity: 0.62 }]} />
                            <View style={[styles.miniLineShort, { backgroundColor: itemTheme.bot.textColor, opacity: 0.34 }]} />
                          </ChatBubbleFrame>
                        </View>
                        <View style={styles.miniUserRow}>
                          <ChatBubbleFrame
                            styleId={id}
                            surface={itemTheme.user}
                            mine
                            compact
                            extraStyle={styles.miniUserFrame}
                          >
                            <View style={[styles.miniLineMed, { backgroundColor: itemTheme.user.textColor, opacity: 0.88 }]} />
                          </ChatBubbleFrame>
                        </View>
                      </View>

                      <View style={styles.cardFooter}>
                        <Text style={styles.cardTitle} numberOfLines={1}>{bubbleStyleDisplayName(id)}</Text>
                        <View style={[styles.radio, selected && styles.radioChecked]}>
                          {selected ? <CheckIcon size={10} color={C.bg} /> : null}
                        </View>
                      </View>
                    </SpringPressable>
                  );
                })}
                {pair.length === 1 ? <View style={styles.cardSpacer} /> : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, atmosphere }) => ({
  body: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 36, gap: 14 },
  liveStage: {
    overflow: 'hidden',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    backgroundColor: C.bg,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 18,
    gap: 12,
    shadowColor: '#0f172a',
    shadowOpacity: 0.09,
    shadowRadius: 18,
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
    fontSize: 12,
    fontWeight: '600',
  },
  liveConversation: {
    gap: 14,
    paddingTop: 8,
    paddingHorizontal: 6,
  },
  liveBotRow: {
    alignItems: 'flex-start',
  },
  liveUserRow: {
    alignItems: 'flex-end',
  },
  liveBubbleMax: {
    maxWidth: '86%',
  },
  liveText: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  grid: {
    gap: 11,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 11,
  },
  card: {
    flex: 1,
    minWidth: 0,
    padding: 9,
    gap: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.055,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  cardSpacer: {
    flex: 1,
  },
  cardSelected: {
    borderWidth: 1.6,
    borderColor: C.paper,
    shadowOpacity: 0.13,
  },
  miniStage: {
    width: '100%',
    height: 104,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: C.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 11,
    paddingVertical: 10,
    justifyContent: 'center',
    gap: 8,
  },
  miniBotRow: {
    width: '100%',
    alignItems: 'flex-start',
  },
  miniUserRow: {
    width: '100%',
    alignItems: 'flex-end',
  },
  miniBotFrame: {
    width: '78%',
  },
  miniUserFrame: {
    width: '68%',
  },
  miniLineLong: {
    height: 3.5,
    borderRadius: 2,
    width: '92%',
    marginBottom: 3,
  },
  miniLineMed: {
    height: 3.5,
    borderRadius: 2,
    width: '84%',
  },
  miniLineShort: {
    height: 3.5,
    borderRadius: 2,
    width: '58%',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingBottom: 2,
    gap: 6,
  },
  cardTitle: {
    flex: 1,
    color: C.text,
    fontSize: 14.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: C.strongBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioChecked: {
    borderColor: C.paper,
    backgroundColor: C.paper,
  },
}), false);
