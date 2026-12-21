import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { t, useTranslation } from '../i18n';
import { Page } from '../components/Page';
import { ChatBubbleFrame } from '../components/ChatBubbleFrame';
import { CheckIcon, SparklesIcon } from '../components/Icons';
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
    case 'minimal': return t('原生极简');
  }
}

function bubbleStyleDescription(styleId: ChatBubbleStyle): string {
  switch (styleId) {
    case 'sakura': return t('高清粉霞和纸底纹配手绘五瓣樱花角饰，浪漫通透');
    case 'starlight': return t('深邃星尘丝绒底纹配鎏金弯月与星芒徽章，精致奢华');
    case 'celadon': return t('宋瓷青釉远山底纹配工笔祥云翠竹角饰，雅致清逸');
    case 'pet': return t('暖奶油棉纸底纹配探头布偶小猫与粉嫩肉球角标，治愈可爱');
    case 'aurora': return t('幻彩极光琉璃底纹配棱镜冰晶角饰，高光灵动');
    case 'minimal': return t('随当前主题自适应配色，干净利落的圆角层次');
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
        <Text style={styles.title}>{t('选择聊天对话气泡')}</Text>
        <Text style={styles.description}>{t('高清插画纹理贴图与精致透明角饰，实时作用于全部单聊与群聊。')}</Text>

        {/* Live stage preview over the active theme backdrop */}
        <View testID="bubble-live-stage" style={styles.liveStage}>
          <ThemeBackdrop intensity={1.08} />
          <View style={styles.liveStageHeader}>
            <View style={styles.liveStageDot} />
            <Text style={styles.liveStageLabel}>{t('实时预览 · {0}', { 0: bubbleStyleDisplayName(bubbleStyle) })}</Text>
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
            <View style={styles.liveBotRow}>
              <ChatBubbleFrame
                styleId={bubbleStyle}
                surface={liveTheme.bot}
                mine={false}
                extraStyle={styles.liveBubbleMax}
              >
                <Text style={[styles.liveText, { color: liveTheme.bot.textColor }]}>
                  {t('已为你排好优先级，第一项是审阅新的界面设计方案。')}
                </Text>
              </ChatBubbleFrame>
            </View>
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <SparklesIcon size={13} color={C.green} />
          <Text style={styles.sectionTitle}>{t('精选插画气泡皮肤')}</Text>
        </View>

        <View style={styles.list}>
          {CHAT_BUBBLE_STYLES.map(id => {
            const selected = bubbleStyle === id;
            const itemTheme = resolveBubbleTheme(id, palette, scheme);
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

        <Text style={styles.note}>{t('气泡样式会保存在本机，可与任意主题自由搭配。')}</Text>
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
    fontSize: 11.5,
    fontWeight: '600',
  },
  liveConversation: {
    gap: 15,
    paddingTop: 10,
    paddingHorizontal: 8,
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
    shadowOpacity: 0.055,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  cardSelected: {
    borderWidth: 1.5,
    borderColor: C.paper,
    shadowOpacity: 0.12,
  },
  miniStage: {
    width: 108,
    height: 78,
    borderRadius: 15,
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
    alignItems: 'flex-start',
  },
  miniUserRow: {
    alignItems: 'flex-end',
  },
  miniBotFrame: {
    width: 58,
  },
  miniUserFrame: {
    width: 52,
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
