import { createContext, useCallback, useContext, useSyncExternalStore, type Context } from 'react';
import { NavigationContext, useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

type ScreenNavLike = {
  isFocused?: () => boolean;
  addListener?: (event: string, listener: () => void) => () => void;
};

const FALLBACK_NAV_CONTEXT = createContext<ScreenNavLike | undefined>(undefined);

/**
 * Safe alternative to `useIsFocused()` for reusable components (such as `Bloub`
 * and `BotAvatar`) that may render inside root overlays outside any screen's
 * `NavigationContext`. Tracks screen focus normally inside screens and defaults
 * to `true` outside screens instead of throwing.
 */
export function useSafeIsFocused(): boolean {
  const NavCtx = NavigationContext as Context<ScreenNavLike | undefined> | undefined;
  const screenNav = useContext(NavCtx ?? FALLBACK_NAV_CONTEXT);

  const subscribe = useCallback(
    (callback: () => void) => {
      if (!screenNav?.addListener) return () => {};
      const unsubFocus = screenNav.addListener('focus', callback);
      const unsubBlur = screenNav.addListener('blur', callback);
      return () => {
        unsubFocus?.();
        unsubBlur?.();
      };
    },
    [screenNav],
  );

  const getSnapshot = useCallback(
    () => (typeof screenNav?.isFocused === 'function' ? Boolean(screenNav.isFocused()) : true),
    [screenNav],
  );

  const contextFocused = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!NavCtx && typeof useIsFocused === 'function') {
    return useIsFocused();
  }
  return contextFocused;
}

/** The screens of the app: the chats, a conversation, and the pages behind them. */
export type RootStackParamList = {
  Chats: undefined;
  Settings: undefined;
  NativeAccounts: { provider?: 'cue' | 'muse'; accountId?: string } | undefined;
  LinkedAccounts: { accountId: string } | undefined;
  CueAgents: { agentId?: string; accountId?: string; storeId?: string; addAccount?: boolean; loginMethod?: 'web' | 'safari' | 'import' } | undefined;
  MuseAgents: { accountId?: string; storeId?: string; addAccount?: boolean; loginMethod?: 'web' | 'import'; reauthorize?: boolean } | undefined;
  CueGroups: { groupId?: string } | undefined;
  ServerStatus: undefined;
  CodexSupervisor: { threadId?: string; connectionUrl?: string } | undefined;
  Hive: undefined;
  Workgroups: { roomId?: string } | undefined;
  Setup: undefined;
  Connection: undefined;
  Models: undefined;
  Voice: undefined;
  Updates: undefined;
  Appearance: undefined;
  BubbleStyle: undefined;
  HomeTopBar: undefined;
  MuseSpacesHub: undefined;
  MuseLibrary: {
    accountId: string;
    botId?: string;
    threadId: string;
    botName?: string;
    initialSection?: 'spaces' | 'documents' | 'images' | 'video' | 'podcasts' | 'files' | 'feed' | 'ideas' | 'goals';
  };
  Departments: undefined;
  Tools: { botId?: string } | undefined;
  Automations: undefined;
  CallReminders: undefined;
  ComputerViewer: { threadId: string };
  PhonePilot: { accountId?: string; botName?: string } | undefined;
  Chat: { threadId: string };
  ChatSettings: { threadId: string };
  ChatModel: { threadId: string };
  SessionHistory: { botId?: string } | undefined;
  SessionTranscript: { botId: string; sessionId: string; title: string };
};

export type AppNavigation = NativeStackNavigationProp<RootStackParamList>;

export function useAppNavigation(): AppNavigation {
  return useNavigation<AppNavigation>();
}
