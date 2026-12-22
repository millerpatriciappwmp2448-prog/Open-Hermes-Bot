import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { readAttachmentBase64 } from './museNative';

export type HiveUploadedAttachment = {
  name: string;
  mime?: string;
  path: string;
  size?: number;
  uri?: string;
};

export type HivePendingAttachment = {
  id: string;
  name: string;
  mimeType: string;
  uri: string;
  size?: number;
  isImage: boolean;
  base64?: string;
  file?: File;
};

export const MAX_HIVE_ATTACHMENTS = 6;
const MAX_HIVE_FILE_BYTES = 12 * 1024 * 1024;

export async function pickHivePhoto(): Promise<HivePendingAttachment | null> {
  if (typeof ImagePicker.requestMediaLibraryPermissionsAsync === 'function') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      throw new Error('请先在 iPhone 设置中允许访问照片。');
    }
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsEditing: false,
    quality: 0.72,
    base64: true,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  const rawName = asset.fileName || asset.uri.split('/').pop() || `photo-${Date.now()}.jpg`;
  const cleanB64 = typeof asset.base64 === 'string' && asset.base64.trim()
    ? asset.base64.replace(/\s+/g, '')
    : undefined;
  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: rawName,
    mimeType: asset.mimeType || 'image/jpeg',
    uri: asset.uri,
    size: asset.fileSize,
    isImage: true,
    ...(cleanB64 ? { base64: cleanB64 } : {}),
    file: asset.file,
  };
}

export async function pickHiveDocument(): Promise<HivePendingAttachment | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  const mimeType = asset.mimeType || 'application/octet-stream';
  return {
    id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: asset.name || `file-${Date.now()}`,
    mimeType,
    uri: asset.uri,
    size: asset.size,
    isImage: mimeType.startsWith('image/'),
    file: asset.file,
  };
}

export async function uploadHivePendingAttachments(
  items: HivePendingAttachment[],
  uploader: (input: { name: string; mimeType: string; base64: string }) => Promise<{ ok?: boolean; name: string; mime?: string; path: string; size?: number }>,
): Promise<HiveUploadedAttachment[]> {
  return Promise.all(
    items.slice(0, MAX_HIVE_ATTACHMENTS).map(async (item): Promise<HiveUploadedAttachment> => {
      let base64 = item.base64 || '';
      let bytes = 0;
      if (base64) {
        const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
        bytes = Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
      } else {
        const read = await readAttachmentBase64({
          uri: item.uri,
          file: item.file,
          name: item.name,
        });
        base64 = read.base64;
        bytes = read.bytes;
      }
      if (bytes > MAX_HIVE_FILE_BYTES) {
        throw new Error(`附件「${item.name}」超过 12 MB 限制。`);
      }
      const res = await uploader({
        name: item.name,
        mimeType: item.mimeType,
        base64,
      });
      return {
        name: res.name || item.name,
        mime: res.mime || item.mimeType,
        path: res.path,
        size: res.size ?? bytes,
        uri: item.uri,
      };
    }),
  );
}
