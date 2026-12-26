import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';
import { CheckIcon, ChevronIcon, CloseIcon, CopyIcon, PhoneIcon } from './Icons';

export type VoiceCallTranscriptTurn = {
  role: 'user' | 'assistant';
  text: string;
};

export type VoiceCallSummaryPayload = {
  durationSec?: number;
  turns: VoiceCallTranscriptTurn[];
  endedAt?: number;
  subtitle?: string;
};

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/**
 * Compact Cue-Desktop-style voice call summary card (`📞 语音通话 >  0:21`).
 * Tapping opens a clean modal sheet showing the full call transcript without
 * cluttering the main chat timeline with raw call-end text markers.
 */
export function VoiceCallSummaryCard({
  durationSec,
  turns,
  subtitle,
  mine = true,
}: VoiceCallSummaryPayload & { mine?: boolean }) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  const cleanSubtitle = typeof subtitle === 'string' ? subtitle.trim() : '';
  const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
  const durationLabel = hasDuration
    ? formatDuration(durationSec)
    : (cleanSubtitle || t('已结束'));
  const validTurns = turns.filter(item => item.text && item.text.trim());

  const handleCopyTranscript = () => {
    if (validTurns.length === 0) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    const formatted = validTurns
      .map(turn => `${turn.role === 'user' ? t('我') : t('对方')}: ${turn.text.trim()}`)
      .join('\n');
    void Clipboard.setStringAsync(formatted).catch(() => undefined);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <Pressable
        testID="voice-call-summary-card"
        accessibilityRole="button"
        accessibilityLabel={`${t('语音通话')} ${durationLabel}`}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.card,
          mine ? styles.cardMine : styles.cardBot,
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.iconTile, mine ? styles.iconTileMine : styles.iconTileBot]}>
          <PhoneIcon size={16} color={mine ? INK.onPaper : C.blue} />
        </View>
        <View style={styles.copy}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, mine ? styles.titleMine : styles.titleBot]}>
              {t('语音通话')}
            </Text>
            <ChevronIcon size={11} color={mine ? INK.onPaperQuiet : C.text2} />
          </View>
          <Text style={[styles.duration, mine ? styles.durationMine : styles.durationBot]}>
            {durationLabel}
          </Text>
        </View>
      </Pressable>

      {open ? (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setOpen(false)}
        >
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View
            style={[
              styles.sheet,
              { paddingBottom: Math.max(20, insets.bottom + 14) },
            ]}
          >
            <View style={styles.sheetHeader}>
              <View style={styles.sheetTitleCol}>
                <View style={styles.sheetTitleWrap}>
                  <PhoneIcon size={15} color={C.blue} />
                  <Text style={styles.sheetTitle}>
                    {`${t('语音通话')} · ${durationLabel}`}
                  </Text>
                </View>
                {validTurns.length > 0 ? (
                  <Text style={styles.sheetSubTitle}>
                    {t('{0} 轮对话', { '0': String(validTurns.length) })}
                  </Text>
                ) : null}
              </View>
              <View style={styles.sheetHeaderActions}>
                {validTurns.length > 0 ? (
                  <Pressable
                    testID="voice-call-copy-transcript"
                    accessibilityRole="button"
                    accessibilityLabel={t('复制记录')}
                    onPress={handleCopyTranscript}
                    style={({ pressed }) => [styles.copyBtn, copied && styles.copyBtnActive, pressed && styles.pressed]}
                  >
                    {copied ? (
                      <CheckIcon size={12} color={C.blue} />
                    ) : (
                      <CopyIcon size={12} color={C.text2} />
                    )}
                    <Text style={[styles.copyBtnText, copied && styles.copyBtnTextActive]}>
                      {copied ? t('已复制') : t('复制记录')}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('关闭')}
                  onPress={() => setOpen(false)}
                  hitSlop={10}
                  style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                >
                  <CloseIcon size={15} color={C.text2} />
                </Pressable>
              </View>
            </View>

            <ScrollView
              style={styles.transcriptScroll}
              contentContainerStyle={styles.transcriptContent}
              showsVerticalScrollIndicator={false}
            >
              {validTurns.length === 0 ? (
                <Text style={styles.emptyText}>
                  {cleanSubtitle || t('本次通话暂无可展示的文字记录。')}
                </Text>
              ) : (
                validTurns.map((turn, idx) => {
                  const isUser = turn.role === 'user';
                  return (
                    <View
                      key={`${turn.role}-${idx}`}
                      style={[
                        styles.turnRow,
                        isUser ? styles.turnRowUser : styles.turnRowBot,
                      ]}
                    >
                      <View
                        style={[
                          styles.turnBubble,
                          isUser ? styles.turnBubbleUser : styles.turnBubbleBot,
                        ]}
                      >
                        <Text
                          selectable
                          style={[
                            styles.turnText,
                            isUser ? styles.turnTextUser : styles.turnTextBot,
                          ]}
                        >
                          {turn.text.trim()}
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
      ) : null}
    </>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minWidth: 162,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  cardMine: {
    backgroundColor: C.paper,
    borderColor: 'rgba(128,128,128,0.22)',
  },
  cardBot: {
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  iconTile: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconTileMine: {
    backgroundColor: 'rgba(128,128,128,0.20)',
  },
  iconTileBot: {
    backgroundColor: C.field,
  },
  copy: {
    gap: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  title: {
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  titleMine: {
    color: INK.onPaper,
  },
  titleBot: {
    color: C.text,
  },
  duration: {
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  durationMine: {
    color: INK.onPaperQuiet,
  },
  durationBot: {
    color: C.text2,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.985 }],
  },
  backdrop: {
    flex: 1,
    backgroundColor: C.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
    maxHeight: '78%',
    minHeight: 240,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  sheetTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sheetTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sheetSubTitle: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '500',
    marginLeft: 23,
  },
  sheetHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  copyBtnActive: {
    backgroundColor: `${C.blue}18`,
  },
  copyBtnText: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  copyBtnTextActive: {
    color: C.blue,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transcriptScroll: {
    flexGrow: 0,
  },
  transcriptContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    gap: 10,
  },
  emptyText: {
    color: C.text2,
    fontSize: 13.5,
    textAlign: 'center',
    paddingVertical: 28,
  },
  turnRow: {
    flexDirection: 'row',
  },
  turnRowUser: {
    justifyContent: 'flex-end',
  },
  turnRowBot: {
    justifyContent: 'flex-start',
  },
  turnBubble: {
    maxWidth: '82%',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 16,
  },
  turnBubbleUser: {
    backgroundColor: C.paper,
    borderBottomRightRadius: 5,
  },
  turnBubbleBot: {
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    borderBottomLeftRadius: 5,
  },
  turnText: {
    fontSize: 14.5,
    lineHeight: 20.5,
  },
  turnTextUser: {
    color: INK.onPaper,
  },
  turnTextBot: {
    color: C.text,
  },
}));
