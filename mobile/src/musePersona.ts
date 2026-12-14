import { t } from './i18n';
import { readMuseWorkspaceFile, writeMuseWorkspaceTextFile } from './museNative';

export const MUSE_PERSONA_FILES = [
  'SOUL.md',
  'IDENTITY.md',
  'AGENTS.md',
  'USER.md',
  'MEMORY.md',
] as const;

export type MusePersonaFileName = (typeof MUSE_PERSONA_FILES)[number];
export const MAX_MUSE_PERSONA_CHARS = 50_000;

export const MUSE_PERSONA_META: Record<
  MusePersonaFileName,
  { label: string; desc: string; syncable?: boolean }
> = {
  'SOUL.md': {
    label: '灵魂人设',
    desc: '定义该 Muse 的性格、表达风格、边界与行为准则',
  },
  'IDENTITY.md': {
    label: '身份档案',
    desc: '记录账号昵称、称呼与自我定位信息',
  },
  'AGENTS.md': {
    label: '协作规范',
    desc: '定义多智能体协作规则、安全红线与工具汇报习惯',
    syncable: true,
  },
  'USER.md': {
    label: '主人档案',
    desc: '你的个人偏好、工作环境与常用指令（支持多账号同步）',
    syncable: true,
  },
  'MEMORY.md': {
    label: '长期记忆',
    desc: '持久化的长期事实、关键结论与上下文沉淀',
  },
};

export function isMusePersonaFile(name: string): name is MusePersonaFileName {
  return (MUSE_PERSONA_FILES as readonly string[]).includes(name);
}

/** Build a timestamped backup path under `your_files/backups/` matching Muse VM layout. */
export function buildPersonaBackupPath(filename: MusePersonaFileName, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    '-',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  return `your_files/backups/${filename}.${stamp}.bak.md`;
}

export type MusePersonaReader = (accountId: string, path: string) => Promise<{ text?: string }>;
export type MusePersonaWriter = (accountId: string, path: string, text: string) => Promise<void>;

/** Read all 5 persona files concurrently; missing files resolve as empty strings. */
export async function readMusePersonaFiles(
  accountId: string,
  reader: MusePersonaReader = readMuseWorkspaceFile,
): Promise<Record<MusePersonaFileName, string>> {
  const result = {
    'SOUL.md': '',
    'IDENTITY.md': '',
    'AGENTS.md': '',
    'USER.md': '',
    'MEMORY.md': '',
  } as Record<MusePersonaFileName, string>;
  const cleanId = String(accountId || '').trim();
  if (!cleanId) return result;
  await Promise.all(
    MUSE_PERSONA_FILES.map(async (fname) => {
      try {
        const res = await reader(cleanId, fname);
        result[fname] = typeof res?.text === 'string' ? res.text : '';
      } catch {
        result[fname] = '';
      }
    }),
  );
  return result;
}

/**
 * Validate whitelist and 50,000-char cap, optionally save a pre-write backup into
 * `your_files/backups/`, and write the target persona file to Muse VM.
 */
export async function saveMusePersonaFile(
  accountId: string,
  filename: MusePersonaFileName,
  content: string,
  opts?: {
    backup?: boolean;
    existingContent?: string;
    reader?: MusePersonaReader;
    writer?: MusePersonaWriter;
    now?: Date;
  },
): Promise<{ backupPath?: string }> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) throw new Error(t('缺少 Muse 账号标识'));
  if (!isMusePersonaFile(filename)) throw new Error(t('不支持该灵魂文件类型'));
  if (typeof content !== 'string') throw new Error(t('文件内容格式无效'));
  if (content.length > MAX_MUSE_PERSONA_CHARS) {
    throw new Error(t('文件内容不能超过 50000 字符'));
  }
  const reader = opts?.reader ?? readMuseWorkspaceFile;
  const writer = opts?.writer ?? writeMuseWorkspaceTextFile;

  let backupPath: string | undefined;
  if (opts?.backup !== false) {
    let previous = opts?.existingContent;
    if (previous === undefined) {
      try {
        previous = (await reader(cleanId, filename))?.text || '';
      } catch {
        previous = '';
      }
    }
    if (previous && previous.trim().length > 0 && previous !== content) {
      const candidateBackup = buildPersonaBackupPath(filename, opts?.now);
      try {
        await writer(cleanId, candidateBackup, previous);
        backupPath = candidateBackup;
      } catch {
        // Best-effort backup must never block saving the persona file.
      }
    }
  }

  await writer(cleanId, filename, content);
  return backupPath ? { backupPath } : {};
}

/** Broadcast `USER.md` or `AGENTS.md` to multiple connected Muse accounts with backups. */
export async function syncMusePersonaAcrossAccounts(
  accountIds: string[],
  filename: 'USER.md' | 'AGENTS.md',
  content: string,
  opts?: {
    backup?: boolean;
    reader?: MusePersonaReader;
    writer?: MusePersonaWriter;
  },
): Promise<{
  syncedAccountIds: string[];
  failedAccountIds: string[];
  backups: Array<{ accountId: string; path: string }>;
}> {
  if (filename !== 'USER.md' && filename !== 'AGENTS.md') {
    throw new Error(t('多账号同步仅支持 USER.md 或 AGENTS.md'));
  }
  if (content.length > MAX_MUSE_PERSONA_CHARS) {
    throw new Error(t('文件内容不能超过 50000 字符'));
  }
  const uniqueIds = Array.from(new Set(accountIds.map(id => String(id || '').trim()).filter(Boolean)));
  const syncedAccountIds: string[] = [];
  const failedAccountIds: string[] = [];
  const backups: Array<{ accountId: string; path: string }> = [];

  for (let i = 0; i < uniqueIds.length; i += 4) {
    const batch = uniqueIds.slice(i, i + 4);
    await Promise.all(
      batch.map(async (id) => {
        try {
          const res = await saveMusePersonaFile(id, filename, content, opts);
          syncedAccountIds.push(id);
          if (res.backupPath) {
            backups.push({ accountId: id, path: res.backupPath });
          }
        } catch {
          failedAccountIds.push(id);
        }
      }),
    );
  }
  return { syncedAccountIds, failedAccountIds, backups };
}
