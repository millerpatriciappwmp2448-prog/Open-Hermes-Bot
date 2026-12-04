import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

/** The screens of the app: the chats, a conversation, and the pages behind them. */
export type RootStackParamList = {
  Chats: undefined;
  Settings: undefined;
  NativeAccounts: { provider?: 'cue' | 'muse'; accountId?: string } | undefined;
  LinkedAccounts: { accountId: string } | undefined;
  CueAgents: { agentId?: string; accountId?: string; storeId?: string; addAccount?: boolean; loginMethod?: 'web' | 'safari' | 'import' } | undefined;
  MuseAgents: { accountId?: string; storeId?: string; addAccount?: boolean; loginMethod?: 'web' | 'import' } | undefined;
  CueGroups: { groupId?: string } | undefined;
  ServerStatus: undefined;
  CodexSupervisor: { threadId?: string; connectionUrl?: string } | undefined;
  Workgroups: { roomId?: string } | undefined;
  Setup: undefined;
  Connection: undefined;
  Models: undefined;
  Voice: undefined;
  Updates: undefined;
  Appearance: undefined;
  Departments: undefined;
  Tools: { botId?: string } | undefined;
  Automations: undefined;
  ComputerViewer: { threadId: string };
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
