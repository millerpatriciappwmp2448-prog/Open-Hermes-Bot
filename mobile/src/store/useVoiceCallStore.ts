import { useCallback, useState } from 'react';
import type { ActiveVoiceCall } from './types';

export function useVoiceCallStore() {
  const [activeCall, setActiveCall] = useState<ActiveVoiceCall | null>(null);

  const startVoiceCall = useCallback((threadId: string, opts?: { incomingReminder?: string }) => {
    const cleanReminder = typeof opts?.incomingReminder === 'string' && opts.incomingReminder.trim()
      ? opts.incomingReminder.trim()
      : undefined;
    setActiveCall(prev =>
      prev && prev.threadId === threadId
        ? { threadId, expandNonce: prev.expandNonce + 1, ...(cleanReminder ? { incomingReminder: cleanReminder } : {}) }
        : { threadId, expandNonce: 0, ...(cleanReminder ? { incomingReminder: cleanReminder } : {}) },
    );
  }, []);

  const endVoiceCall = useCallback(() => {
    setActiveCall(null);
  }, []);

  return { activeCall, startVoiceCall, endVoiceCall };
}
