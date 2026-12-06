import {
  NavigationContainer,
  DarkTheme,
  DefaultTheme,
  useNavigationContainerRef,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StoreProvider } from './src/store';
import { ChatScreen } from './src/screens/ChatScreen';
import { ChatSettingsScreen } from './src/screens/ChatSettingsScreen';
import { ChatModelScreen } from './src/screens/ChatModelScreen';
import { SessionHistoryScreen } from './src/screens/SessionHistoryScreen';
import { SessionTranscriptScreen } from './src/screens/SessionTranscriptScreen';
import { ConversationsScreen } from './src/screens/ConversationsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { LinkedAccountsScreen } from './src/screens/LinkedAccountsScreen';
import { NativeAccountsScreen } from './src/screens/NativeAccountsScreen';
import { CueAgentsScreen } from './src/screens/CueAgentsScreen';
import { MuseAgentsScreen } from './src/screens/MuseAgentsScreen';
import { CueGroupsScreen } from './src/screens/CueGroupsScreen';
import { WorkgroupsScreen } from './src/screens/WorkgroupsScreen';
import { ServerStatusScreen } from './src/screens/ServerStatusScreen';
import { CodexSupervisorScreen } from './src/screens/CodexSupervisorScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { ConnectionScreen } from './src/screens/ConnectionScreen';
import { ModelsScreen } from './src/screens/ModelsScreen';
import { VoiceScreen } from './src/screens/VoiceScreen';
import { UpdatesScreen } from './src/screens/UpdatesScreen';
import { AppearanceScreen } from './src/screens/AppearanceScreen';
import { DepartmentsScreen } from './src/screens/DepartmentsScreen';
import { ToolsScreen } from './src/screens/ToolsScreen';
import { AutomationsScreen } from './src/screens/AutomationsScreen';
import { ComputerViewerScreen } from './src/screens/ComputerViewerScreen';
import type { RootStackParamList } from './src/nav';
import { useEffect, useMemo, useState } from 'react';
import { useTheme } from './src/theme';
import { useInitializeAppearance } from './src/appearance';
import { useInitializeLanguage } from './src/i18n';
import { AvatarMotionProvider } from './src/components/AvatarMotion';
import { ReplyNotificationRouter } from './src/components/ReplyNotificationRouter';
import { LiveTaskPill } from './src/components/LiveTaskPill';
import { ShareLinkRouter } from './src/components/ShareLinkRouter';
import { CrashGuard } from './src/components/CrashGuard';
import { readSoundEffectsEnabled } from './src/soundEffects';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function App() {
  return (
    <CrashGuard>
      <AppRoot />
    </CrashGuard>
  );
}

function AppRoot() {
  useInitializeLanguage();
  useInitializeAppearance();
  const { C, scheme, ready } = useTheme();
  const navigation = useNavigationContainerRef<RootStackParamList>();
  const [navigationReady, setNavigationReady] = useState(false);
  const [routeMeta, setRouteMeta] = useState<{ name?: string; threadId?: string }>({});
  useEffect(() => {
    void readSoundEffectsEnabled();
  }, []);
  const syncRoute = () => {
    if (!navigation.isReady()) return;
    const current = navigation.getCurrentRoute();
    const params = current?.params as { threadId?: string } | undefined;
    setRouteMeta({ name: current?.name, threadId: params?.threadId });
  };
  const theme = useMemo<Theme>(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: C.bg, card: C.bg, text: C.text, border: C.divider, primary: C.paper } };
  }, [C, scheme]);
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <StoreProvider>
        <AvatarMotionProvider>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          <ReplyNotificationRouter navigation={navigation} ready={navigationReady} />
          <NavigationContainer
            ref={navigation}
            onReady={() => {
              setNavigationReady(true);
              syncRoute();
            }}
            onStateChange={syncRoute}
            theme={theme}
          >
            <Stack.Navigator
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: C.bg },
                // The page comes in from the right and the same gesture takes
                // it back: the screen follows the finger, and cancels.
                animation: 'slide_from_right',
                gestureEnabled: true,
                fullScreenGestureEnabled: true,
              }}
            >
              <Stack.Screen name="Chats" component={ConversationsScreen} />
              <Stack.Screen name="Chat" component={ChatScreen} />
              <Stack.Screen name="ChatSettings" component={ChatSettingsScreen} />
              <Stack.Screen name="ChatModel" component={ChatModelScreen} />
              <Stack.Screen name="SessionHistory" component={SessionHistoryScreen} />
              <Stack.Screen name="SessionTranscript" component={SessionTranscriptScreen} />
              <Stack.Screen name="Settings" component={SettingsScreen} />
              <Stack.Screen name="NativeAccounts" component={NativeAccountsScreen} />
              <Stack.Screen name="LinkedAccounts" component={LinkedAccountsScreen} />
              <Stack.Screen name="CueAgents" component={CueAgentsScreen} />
              <Stack.Screen name="MuseAgents" component={MuseAgentsScreen} />
              <Stack.Screen name="CueGroups" component={CueGroupsScreen} />
              <Stack.Screen name="Workgroups" component={WorkgroupsScreen} />
              <Stack.Screen name="ServerStatus" component={ServerStatusScreen} />
              <Stack.Screen name="CodexSupervisor" component={CodexSupervisorScreen} />
              <Stack.Screen name="Setup" component={SetupScreen} />
              <Stack.Screen name="Connection" component={ConnectionScreen} />
              <Stack.Screen name="Models" component={ModelsScreen} />
              <Stack.Screen name="Voice" component={VoiceScreen} />
              <Stack.Screen name="Updates" component={UpdatesScreen} />
              <Stack.Screen name="Appearance" component={AppearanceScreen} />
              <Stack.Screen name="Departments" component={DepartmentsScreen} />
              <Stack.Screen name="Tools" component={ToolsScreen} />
              <Stack.Screen name="Automations" component={AutomationsScreen} />
              <Stack.Screen name="ComputerViewer" component={ComputerViewerScreen} />
            </Stack.Navigator>
          </NavigationContainer>
          <LiveTaskPill
            navigation={navigation}
            ready={navigationReady}
            currentRouteName={routeMeta.name}
            currentThreadId={routeMeta.threadId}
          />
          <ShareLinkRouter navigation={navigation} ready={navigationReady} />
        </AvatarMotionProvider>
      </StoreProvider>
    </SafeAreaProvider>
  );
}
