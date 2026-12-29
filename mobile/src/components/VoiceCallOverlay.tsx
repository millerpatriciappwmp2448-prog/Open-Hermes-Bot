import { useEffect } from 'react';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import type { RootStackParamList } from '../nav';
import { getProviderForBot } from '../providers';
import { useStore } from '../store';
import { addVoiceCallSummary } from '../voiceCallSummaryStore';
import { VoiceCallModal } from './VoiceCallModal';

export function VoiceCallOverlay({
  navigation,
  ready,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  const {
    activeCall,
    endVoiceCall,
    threadById,
    botById,
    messages,
    send,
    stop,
    loadNativeHistory,
  } = useStore();

  const thread = activeCall ? threadById(activeCall.threadId) : undefined;
  const bot = thread?.kind === 'bot' ? botById(thread.botId) : undefined;
  const turns = activeCall ? (messages[activeCall.threadId] ?? []) : [];
  const providerDesc = getProviderForBot(bot);
  const accountId = bot?.nativeBinding?.accountId;

  useEffect(() => {
    if (activeCall && !thread) {
      endVoiceCall?.();
    }
  }, [activeCall, thread, endVoiceCall]);

  if (!activeCall || !thread) return null;

  return (
    <VoiceCallModal
      key={activeCall.threadId}
      visible
      expandNonce={activeCall.expandNonce}
      incomingReminder={activeCall.incomingReminder}
      onClose={() => endVoiceCall?.()}
      onCallEnded={summary => {
        if (summary && (summary.durationSec > 0 || summary.turns.length > 0)) {
          const lastMsg = turns[turns.length - 1];
          addVoiceCallSummary(thread.id, {
            durationSec: summary.durationSec,
            turns: summary.turns,
            startedAt: summary.startedAt,
            endedAt: summary.endedAt ?? Date.now(),
            afterMessageId: lastMsg?.id,
          });
        }
        if (providerDesc.capabilities.supportsOfficialVoiceCall && accountId) {
          void loadNativeHistory(thread.id).catch(() => undefined);
        }
      }}
      onOpenChat={() => {
        if (ready && navigation.isReady()) {
          navigation.navigate('Chat', { threadId: thread.id });
        }
      }}
      thread={thread}
      bot={bot}
      messages={turns}
      onSend={text => send(thread.id, { text })}
      onStop={() => stop(thread.id)}
    />
  );
}
