import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Path, Rect } from 'react-native-svg';
import type { MessageArtifact } from '../data';
import { t } from '../i18n';
import {
  addMuseAudioPlaybackListener,
  getCachedMuseChatMediaMeta,
  getCachedMuseChatMediaUri,
  museNative,
  resolveMuseChatMedia,
  resolveMuseChatMediaMeta,
  type MuseResolvedChatMedia,
} from '../museNative';
import { themedStyles } from '../theme';
import { CheckIcon, RefreshIcon, VoiceWaveIcon } from './Icons';

function PlayTriangleIcon({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M7.5 5.25v13.5l11.25-6.75z" fill={color} />
    </Svg>
  );
}

function PauseBarsIcon({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={6.5} y={5.5} width={4} height={13} rx={1.3} fill={color} />
      <Rect x={13.5} y={5.5} width={4} height={13} rx={1.3} fill={color} />
    </Svg>
  );
}

function formatAudioMs(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function MuseChatImageTile({
  accountId,
  artifact,
  single,
  mine,
  onPreviewImage,
  onSelectImageOption,
}: {
  accountId: string;
  artifact: MessageArtifact;
  single: boolean;
  mine: boolean;
  onPreviewImage: (url: string, title: string) => void;
  onSelectImageOption?: (artifact: MessageArtifact) => void;
}) {
  const { styles, C } = useStyles();
  const source = artifact.path || artifact.url || '';
  const inlineDataUri = artifact.dataBase64
    ? `data:${artifact.mimeType || 'image/png'};base64,${artifact.dataBase64}`
    : null;
  const syncUri = inlineDataUri || (source ? getCachedMuseChatMediaUri?.(accountId, source) : null) || null;
  const [resolvedUri, setResolvedUri] = useState<string | null>(syncUri);
  const [loading, setLoading] = useState(!syncUri && Boolean(source));
  const [failed, setFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let active = true;
    const immediate = inlineDataUri || (source ? getCachedMuseChatMediaUri?.(accountId, source) : null) || null;
    if (immediate) {
      setResolvedUri(immediate);
      setLoading(false);
      setFailed(false);
      return () => { active = false; };
    }
    if (!source) {
      setResolvedUri(null);
      setLoading(false);
      setFailed(true);
      return () => { active = false; };
    }
    setLoading(true);
    setFailed(false);
    void Promise.resolve(
      typeof resolveMuseChatMedia === 'function'
        ? resolveMuseChatMedia(accountId, source, 'image')
        : (/^https?:\/\//i.test(source) ? source : null),
    ).then(uri => {
      if (!active) return;
      if (uri) {
        setResolvedUri(uri);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }).catch(() => {
      if (active) setFailed(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [accountId, inlineDataUri, retryToken, source]);

  const NativeImage = Image;
  const optionNumber = artifact.optionIndex !== undefined ? artifact.optionIndex + 1 : undefined;
  const hasOptionBadge = Boolean(artifact.widgetId && optionNumber !== undefined);

  return (
    <View
      testID={`muse-chat-image-tile-${artifact.optionIndex ?? artifact.id}`}
      style={[
        single ? styles.singleImageTile : styles.gridImageTile,
        artifact.selected && styles.tileSelected,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={artifact.name}
        onPress={() => {
          if (resolvedUri) {
            void Haptics.selectionAsync?.().catch(() => undefined);
            onPreviewImage(resolvedUri, artifact.name);
          } else if (failed) {
            setRetryToken(n => n + 1);
          }
        }}
        style={styles.tileFill}
      >
        {resolvedUri && NativeImage ? (
          <NativeImage
            source={{ uri: resolvedUri }}
            style={styles.tileImage}
            resizeMode="cover"
          />
        ) : (
          <View style={styles.tilePlaceholder}>
            {loading ? (
              <ActivityIndicator size="small" color={C.text2} />
            ) : (
              <View style={styles.tileRetryRow}>
                <RefreshIcon size={13} color={C.text2} />
                <Text style={styles.tileRetryText}>{t('重新加载')}</Text>
              </View>
            )}
          </View>
        )}
      </Pressable>
      {hasOptionBadge ? (
        <Pressable
          testID={`muse-image-option-select-${artifact.optionIndex}`}
          accessibilityRole="button"
          accessibilityLabel={t('选择第 {0} 项', { '0': String(optionNumber) })}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            onSelectImageOption?.(artifact);
          }}
          style={({ pressed }) => [
            styles.optionSelectPill,
            artifact.selected && styles.optionSelectPillActive,
            pressed && styles.pressed,
          ]}
        >
          {artifact.selected ? <CheckIcon size={10} color="#ffffff" /> : null}
          <Text style={[styles.optionSelectText, artifact.selected && styles.optionSelectTextActive]}>
            {artifact.selected ? `${optionNumber} · ${t('已选')}` : `${optionNumber} · ${t('选择')}`}
          </Text>
        </Pressable>
      ) : null}
      {!hasOptionBadge && mine ? null : null}
    </View>
  );
}

function MuseChatAudioRow({
  accountId,
  messageId,
  artifact,
  mine,
}: {
  accountId: string;
  messageId: string;
  artifact: MessageArtifact;
  mine: boolean;
}) {
  const { styles, C } = useStyles();
  const clipId = `${messageId}:${artifact.id}`;
  const source = artifact.path || artifact.url || '';
  const initialDurationMs = artifact.durationSec ? Math.round(artifact.durationSec * 1000) : 0;
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<'idle' | 'playing' | 'paused' | 'error'>('idle');
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(initialDurationMs);
  const [errorMsg, setErrorMsg] = useState('');
  const localUriRef = useRef<string | null>(
    source ? getCachedMuseChatMediaUri?.(accountId, source) ?? null : null,
  );

  useEffect(() => {
    setDurationMs(prev => (prev > 0 ? prev : initialDurationMs));
  }, [initialDurationMs]);

  useEffect(() => {
    if (typeof addMuseAudioPlaybackListener !== 'function') return undefined;
    const sub = addMuseAudioPlaybackListener(event => {
      if (!event || event.clipId !== clipId) return;
      if (event.status === 'playing') {
        setStatus('playing');
        setErrorMsg('');
      } else if (event.status === 'paused') {
        setStatus('paused');
      } else if (event.status === 'ended' || event.status === 'stopped') {
        setStatus('idle');
        setPositionMs(0);
      } else if (event.status === 'error') {
        setStatus('error');
        setErrorMsg(t('语音加载失败，点击重试'));
      }
      if (typeof event.positionMs === 'number' && Number.isFinite(event.positionMs)) {
        setPositionMs(event.positionMs);
      }
      if (typeof event.durationMs === 'number' && Number.isFinite(event.durationMs) && event.durationMs > 0) {
        setDurationMs(event.durationMs);
      }
    });
    return () => {
      sub.remove();
      void museNative.stopAudioFile?.(clipId).catch(() => undefined);
    };
  }, [clipId]);

  const handleTogglePlay = useCallback(async () => {
    if (loading) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setErrorMsg('');
    try {
      let uri = localUriRef.current;
      if (!uri && source) {
        setLoading(true);
        uri = typeof resolveMuseChatMedia === 'function'
          ? await resolveMuseChatMedia(accountId, source, 'audio')
          : (/^(?:file:\/\/|https?:\/\/)/i.test(source) ? source : null);
        localUriRef.current = uri;
      }
      if (!uri || typeof museNative.togglePlayAudioFile !== 'function') {
        setStatus('error');
        setErrorMsg(t('语音加载失败，点击重试'));
        return;
      }
      const res = await museNative.togglePlayAudioFile(clipId, uri, true);
      if (res?.ok === false || res?.status === 'error') {
        setStatus('error');
        setErrorMsg(t('语音加载失败，点击重试'));
        return;
      }
      if (res?.status === 'playing') setStatus('playing');
      else if (res?.status === 'paused') setStatus('paused');
      if (typeof res?.positionMs === 'number') setPositionMs(res.positionMs);
      if (typeof res?.durationMs === 'number' && res.durationMs > 0) setDurationMs(res.durationMs);
    } catch {
      setStatus('error');
      setErrorMsg(t('语音加载失败，点击重试'));
    } finally {
      setLoading(false);
    }
  }, [accountId, clipId, loading, source]);

  const totalMs = Math.max(durationMs, initialDurationMs);
  const progressPct = totalMs > 0 ? Math.min(100, Math.max(0, Math.round((positionMs / totalMs) * 100))) : 0;
  const playing = status === 'playing';
  const titleText = artifact.isVoiceNote ? t('语音消息') : artifact.name;
  const timeText = loading
    ? t('正在加载语音…')
    : errorMsg
      ? errorMsg
      : playing || positionMs > 0
        ? `${formatAudioMs(positionMs)}${totalMs > 0 ? ` / ${formatAudioMs(totalMs)}` : ''}`
        : totalMs > 0
          ? formatAudioMs(totalMs)
          : t('语音消息');

  return (
    <Pressable
      testID={`muse-audio-bubble-${artifact.id}`}
      accessibilityRole="button"
      accessibilityLabel={playing ? t('暂停语音') : t('播放语音')}
      onPress={() => void handleTogglePlay()}
      style={({ pressed }) => [
        styles.audioCard,
        mine ? styles.audioCardMine : styles.audioCardBot,
        pressed && styles.pressed,
      ]}
    >
      <View
        testID={`muse-audio-play-${artifact.id}`}
        style={[styles.audioPlayBtn, mine ? styles.audioPlayBtnMine : styles.audioPlayBtnBot]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={mine ? C.text : '#ffffff'} />
        ) : playing ? (
          <PauseBarsIcon size={14} color={mine ? C.text : '#ffffff'} />
        ) : (
          <PlayTriangleIcon size={14} color={mine ? C.text : '#ffffff'} />
        )}
      </View>
      <View style={styles.audioBody}>
        <View style={styles.audioHeaderRow}>
          <VoiceWaveIcon size={13} color={mine ? C.bg : C.blue} />
          <Text numberOfLines={1} style={[styles.audioTitle, mine && styles.audioTextMine]}>
            {titleText}
          </Text>
        </View>
        <View style={[styles.audioTrack, mine && styles.audioTrackMine]}>
          <View
            style={[
              styles.audioFill,
              mine ? styles.audioFillMine : styles.audioFillBot,
              { width: `${playing && progressPct < 6 ? 8 : progressPct}%` },
            ]}
          />
        </View>
        <Text
          numberOfLines={1}
          style={[
            styles.audioMeta,
            mine && styles.audioMetaMine,
            errorMsg ? { color: C.red } : null,
          ]}
        >
          {timeText}
        </Text>
      </View>
    </Pressable>
  );
}

export function MuseChatVideoTile({
  accountId,
  artifact,
  mine = false,
}: {
  accountId: string;
  artifact: MessageArtifact;
  mine?: boolean;
}) {
  const { styles, C } = useStyles();
  const source = artifact.path || artifact.url || '';
  const initialMeta = source ? getCachedMuseChatMediaMeta?.(accountId, source) : null;
  const [localUri, setLocalUri] = useState<string | null>(initialMeta?.localUri || null);
  const [posterUri, setPosterUri] = useState<string | null>(
    initialMeta?.posterUri || (artifact.posterUrl && /^https?:|^file:/i.test(artifact.posterUrl) ? artifact.posterUrl : null),
  );
  const [durationSec, setDurationSec] = useState<number>(initialMeta?.durationSec || artifact.durationSec || 0);
  const [dimensions, setDimensions] = useState<{ w?: number; h?: number }>({
    w: initialMeta?.width || artifact.width,
    h: initialMeta?.height || artifact.height,
  });
  const [loading, setLoading] = useState(!initialMeta?.localUri && Boolean(source));
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let active = true;
    const cached = source ? getCachedMuseChatMediaMeta?.(accountId, source) : null;
    if (cached?.localUri) {
      setLocalUri(cached.localUri);
      if (cached.posterUri) setPosterUri(cached.posterUri);
      if (cached.durationSec) setDurationSec(cached.durationSec);
      if (cached.width && cached.height) setDimensions({ w: cached.width, h: cached.height });
      setLoading(false);
      setFailed(false);
      return () => { active = false; };
    }
    if (!source) {
      setLoading(false);
      setFailed(true);
      return () => { active = false; };
    }
    setLoading(true);
    setFailed(false);
    void Promise.resolve(
      typeof resolveMuseChatMediaMeta === 'function'
        ? resolveMuseChatMediaMeta(accountId, source, 'video')
        : (/^https?:\/\//i.test(source) ? ({ localUri: source } as MuseResolvedChatMedia) : null),
    ).then(meta => {
      if (!active) return;
      if (meta?.localUri) {
        setLocalUri(meta.localUri);
        if (meta.posterUri) setPosterUri(meta.posterUri);
        if (meta.durationSec) setDurationSec(meta.durationSec);
        if (meta.width && meta.height) setDimensions({ w: meta.width, h: meta.height });
        setFailed(false);
      } else {
        setFailed(true);
      }
    }).catch(() => {
      if (active) setFailed(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [accountId, retryToken, source]);

  const handlePress = useCallback(async () => {
    if (loading || opening) return;
    if (failed || !localUri) {
      setRetryToken(n => n + 1);
      return;
    }
    void Haptics.selectionAsync?.().catch(() => undefined);
    setOpening(true);
    try {
      const target = localUri || source;
      if (typeof museNative.presentVideoPlayer === 'function') {
        const shown = await museNative.presentVideoPlayer(target);
        if (shown) return;
      }
      if (/^https?:\/\//i.test(target)) {
        await Linking?.openURL?.(target);
      }
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }, [failed, loading, localUri, opening, source]);

  const ratio = dimensions.w && dimensions.h
    ? Math.max(0.75, Math.min(1.85, dimensions.w / dimensions.h))
    : 16 / 9;
  const tileWidth = 264;
  const tileHeight = Math.round(tileWidth / ratio);
  const durationBadge = durationSec > 0 ? formatAudioMs(Math.round(durationSec * 1000)) : '';
  const NativeImage = Image;

  return (
    <Pressable
      testID={`muse-video-card-${artifact.id}`}
      accessibilityRole="button"
      accessibilityLabel={artifact.name || t('播放视频')}
      onPress={() => void handlePress()}
      style={({ pressed }) => [
        styles.videoCard,
        { width: tileWidth, height: tileHeight },
        mine && styles.videoCardMine,
        pressed && styles.pressed,
      ]}
    >
      {posterUri && NativeImage ? (
        <NativeImage source={{ uri: posterUri }} style={styles.tileImage} resizeMode="cover" />
      ) : (
        <View style={styles.videoFallbackBg} />
      )}
      <View style={styles.videoCenterWrap}>
        <View style={styles.videoPlayCircle}>
          {loading || opening ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : failed ? (
            <RefreshIcon size={16} color="#ffffff" />
          ) : (
            <PlayTriangleIcon size={18} color="#ffffff" />
          )}
        </View>
        {failed && !loading ? (
          <Text style={styles.videoErrorText}>{t('视频加载失败，点击重试')}</Text>
        ) : null}
      </View>
      {durationBadge ? (
        <View testID={`muse-video-duration-${artifact.id}`} style={styles.videoDurationPill}>
          <Text style={styles.videoDurationText}>{durationBadge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function MuseChatMedia({
  accountId,
  messageId,
  artifacts,
  mine = false,
  onPreviewImage,
  onSelectImageOption,
}: {
  accountId: string;
  messageId: string;
  artifacts: MessageArtifact[];
  mine?: boolean;
  onPreviewImage: (url: string, title: string) => void;
  onSelectImageOption?: (artifact: MessageArtifact) => void;
}) {
  const { styles } = useStyles();
  const images = artifacts.filter(art => art.kind === 'image');
  const videos = artifacts.filter(art => art.kind === 'video');
  const audios = artifacts.filter(art => art.kind === 'audio');
  if (!images.length && !videos.length && !audios.length) return null;

  const isMulti = images.length > 1;
  return (
    <View style={[styles.root, mine && styles.rootMine]}>
      {images.length > 0 ? (
        <View
          testID="muse-chat-image-grid"
          style={isMulti ? styles.gridCard : styles.singleCard}
        >
          <View style={isMulti ? styles.gridWrap : undefined}>
            {images.map(art => (
              <MuseChatImageTile
                key={art.id}
                accountId={accountId}
                artifact={art}
                single={!isMulti}
                mine={mine}
                onPreviewImage={onPreviewImage}
                onSelectImageOption={onSelectImageOption}
              />
            ))}
          </View>
        </View>
      ) : null}
      {videos.map(art => (
        <MuseChatVideoTile
          key={art.id}
          accountId={accountId}
          artifact={art}
          mine={mine}
        />
      ))}
      {audios.map(art => (
        <MuseChatAudioRow
          key={art.id}
          accountId={accountId}
          messageId={messageId}
          artifact={art}
          mine={mine}
        />
      ))}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { gap: 6, marginTop: 4, alignSelf: 'flex-start', maxWidth: '100%' },
  rootMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  singleCard: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  gridCard: {
    width: 258,
    padding: 6,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  singleImageTile: {
    width: 220,
    height: 220,
    borderRadius: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  gridImageTile: {
    width: 119,
    height: 119,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: C.field,
    position: 'relative',
  },
  tileSelected: {
    borderWidth: 2,
    borderColor: C.blue,
  },
  tileFill: {
    width: '100%',
    height: '100%',
  },
  tileImage: {
    width: '100%',
    height: '100%',
  },
  tilePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  tileRetryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tileRetryText: {
    color: INK.quiet,
    fontSize: 11,
    fontWeight: '500',
  },
  optionSelectPill: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  optionSelectPillActive: {
    backgroundColor: C.blue,
  },
  optionSelectText: {
    color: '#ffffff',
    fontSize: 10.5,
    fontWeight: '600',
  },
  optionSelectTextActive: {
    color: '#ffffff',
  },
  audioCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 212,
    maxWidth: 272,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 16,
    borderWidth: 1,
  },
  audioCardBot: {
    backgroundColor: C.cardRaised,
    borderColor: C.line,
  },
  audioCardMine: {
    backgroundColor: C.text,
    borderColor: C.text,
  },
  audioPlayBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPlayBtnBot: {
    backgroundColor: C.blue,
  },
  audioPlayBtnMine: {
    backgroundColor: C.bg,
  },
  audioBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  audioHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  audioTitle: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  audioTextMine: {
    color: C.bg,
  },
  audioTrack: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: C.field,
    overflow: 'hidden',
  },
  audioTrackMine: {
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  audioFill: {
    height: '100%',
    borderRadius: 2,
  },
  audioFillBot: {
    backgroundColor: C.blue,
  },
  audioFillMine: {
    backgroundColor: C.bg,
  },
  audioMeta: {
    color: INK.quiet,
    fontSize: 10.5,
  },
  audioMetaMine: {
    color: C.bg,
    opacity: 0.8,
  },
  videoCard: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: C.line,
    position: 'relative',
  },
  videoCardMine: {
    alignSelf: 'flex-end',
  },
  videoFallbackBg: {
    ...({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const),
    backgroundColor: '#1e293b',
  },
  videoCenterWrap: {
    ...({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const),
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  videoPlayCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15, 23, 42, 0.66)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoErrorText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
    backgroundColor: 'rgba(15, 23, 42, 0.68)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  videoDurationPill: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
  },
  videoDurationText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.72,
  },
}));
