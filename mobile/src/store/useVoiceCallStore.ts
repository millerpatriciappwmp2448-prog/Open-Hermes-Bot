import { useCallback, useState } from 'react';
import type { ActiveVoiceCall } from './types';

export function useVoiceCallStore() {
  const [activeCall, setActiveCall] = useState<ActiveVoiceCall | null>(null);

  const startVoiceCall = useCallback((threadId: string) => {
    setActiveCall(prev =>
      prev && prev.threadId === threadId
        ? { threadId, expandNonce: prev.expandNonce + 1 }
        : { threadId, expandNonce: 0 },
    );
  }, []);

  const endVoiceCall = useCallback(() => {
    setActiveCall(null);
  }, []);

  return { activeCall, startVoiceCall, endVoiceCall };
}
