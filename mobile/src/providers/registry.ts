import type { Bot } from '../data';
import { createCueVoiceTransport, cueProvider, type CueVoiceDeps } from './cueProvider';
import { hermesProvider } from './hermesProvider';
import { createMuseVoiceTransport, museProvider, type MuseVoiceDeps } from './museProvider';
import type { AgentProviderDescriptor, AgentProviderId, OfficialVoiceTransport } from './types';

const registry = new Map<AgentProviderId, AgentProviderDescriptor>([
  [hermesProvider.id, hermesProvider],
  [museProvider.id, museProvider],
  [cueProvider.id, cueProvider],
]);

export function resolveBotProviderId(bot?: Bot): AgentProviderId {
  const nativeProvider = bot?.nativeBinding?.provider;
  if (nativeProvider) return nativeProvider;
  return 'hermes';
}

export function getAgentProvider(id: AgentProviderId): AgentProviderDescriptor {
  return registry.get(id) ?? hermesProvider;
}

export function getProviderForBot(bot?: Bot): AgentProviderDescriptor {
  return getAgentProvider(resolveBotProviderId(bot));
}

export function listAgentProviders(): AgentProviderDescriptor[] {
  return Array.from(registry.values());
}

export function registerAgentProvider(descriptor: AgentProviderDescriptor): void {
  registry.set(descriptor.id, descriptor);
}

export function resolveOfficialVoiceForBot(
  bot: Bot | undefined,
  overrides?: MuseVoiceDeps & CueVoiceDeps,
): OfficialVoiceTransport | undefined {
  const providerId = resolveBotProviderId(bot);
  if (providerId === 'muse' && overrides && (overrides.museNative || overrides.addMuseOfficialVoiceListener)) {
    return createMuseVoiceTransport(overrides);
  }
  if (providerId === 'cue' && overrides && (overrides.cueNative || overrides.addCueOfficialVoiceListener)) {
    return createCueVoiceTransport(overrides);
  }
  return getAgentProvider(providerId).voice;
}
