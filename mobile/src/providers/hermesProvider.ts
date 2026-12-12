import type { AgentProviderDescriptor } from './types';

export const hermesProvider: AgentProviderDescriptor = {
  id: 'hermes',
  displayName: 'Hermes',
  defaultAccent: '#4f9d8f',
  capabilities: {
    supportsOfficialVoiceCall: false,
    supportsAttachments: true,
    supportsSideSessions: false,
    supportsWorkspaceSheet: false,
    supportsCloudDesktop: true,
    supportsInteractivePrompts: false,
    usePhoneCallIcon: false,
  },
};
