import { File, Paths } from 'expo-file-system';
import type { ChatPreferences } from './chatPreferences';
import type { Bot, Message, Thread } from './data';
import type { ModelRef } from './modelSelection';

const FILE_NAME = 'hermes-snapshot-v1.json';
const MAX_CACHED_MESSAGES_PER_THREAD = 30;
let storageQueue: Promise<unknown> = Promise.resolve();

export type HermesSnapshot = {
  hostUrl: string;
  bots: Bot[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  pinnedOrder: string[];
  localPinned: Record<string, boolean>;
  modelPicks: Record<string, ModelRef>;
  chatPreferences: Record<string, ChatPreferences>;
};

const EMPTY: HermesSnapshot = {
  hostUrl: '',
  bots: [],
  threads: [],
  messages: {},
  pinnedOrder: [],
  localPinned: {},
  modelPicks: {},
  chatPreferences: {},
};

function file(): File {
  return new File(Paths.document, FILE_NAME);
}

export function trimCachedMessages(messages: Record<string, Message[]>): Record<string, Message[]> {
  const out: Record<string, Message[]> = {};
  for (const [threadId, rows] of Object.entries(messages || {})) {
    if (!Array.isArray(rows) || !rows.length) continue;
    out[threadId] = rows.slice(-MAX_CACHED_MESSAGES_PER_THREAD);
  }
  return out;
}

export async function readHermesSnapshot(): Promise<HermesSnapshot> {
  const operation = storageQueue.then(async () => {
    try {
      const target = file();
      if (!target.exists) return { ...EMPTY };
      const value = JSON.parse(await target.text()) as Partial<HermesSnapshot>;
      return {
        hostUrl: typeof value.hostUrl === 'string' ? value.hostUrl : '',
        bots: Array.isArray(value.bots) ? value.bots : [],
        threads: Array.isArray(value.threads) ? value.threads : [],
        messages: value.messages && typeof value.messages === 'object' ? value.messages : {},
        pinnedOrder: Array.isArray(value.pinnedOrder) ? value.pinnedOrder.filter((id): id is string => typeof id === 'string') : [],
        localPinned: value.localPinned && typeof value.localPinned === 'object' ? value.localPinned : {},
        modelPicks: value.modelPicks && typeof value.modelPicks === 'object' ? value.modelPicks : {},
        chatPreferences: value.chatPreferences && typeof value.chatPreferences === 'object' ? value.chatPreferences : {},
      };
    } catch {
      return { ...EMPTY };
    }
  });
  storageQueue = operation.catch(() => undefined);
  return operation;
}

export async function writeHermesSnapshot(patch: Partial<HermesSnapshot>): Promise<void> {
  const operation = storageQueue.then(async () => {
    const destination = file();
    let previous: HermesSnapshot = { ...EMPTY };
    try {
      if (destination.exists) {
        const parsed = JSON.parse(await destination.text()) as Partial<HermesSnapshot>;
        previous = {
          hostUrl: typeof parsed.hostUrl === 'string' ? parsed.hostUrl : '',
          bots: Array.isArray(parsed.bots) ? parsed.bots : [],
          threads: Array.isArray(parsed.threads) ? parsed.threads : [],
          messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
          pinnedOrder: Array.isArray(parsed.pinnedOrder) ? parsed.pinnedOrder : [],
          localPinned: parsed.localPinned && typeof parsed.localPinned === 'object' ? parsed.localPinned : {},
          modelPicks: parsed.modelPicks && typeof parsed.modelPicks === 'object' ? parsed.modelPicks : {},
          chatPreferences: parsed.chatPreferences && typeof parsed.chatPreferences === 'object' ? parsed.chatPreferences : {},
        };
      }
    } catch {
      previous = { ...EMPTY };
    }
    const next: HermesSnapshot = {
      ...previous,
      ...patch,
      messages: patch.messages !== undefined ? trimCachedMessages(patch.messages) : previous.messages,
    };
    const temporary = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
    await temporary.write(JSON.stringify(next));
    await temporary.move(destination, { overwrite: true });
  });
  storageQueue = operation.catch(() => undefined);
  await operation;
}

export async function clearHermesHostSnapshot(): Promise<void> {
  const previous = await readHermesSnapshot();
  await writeHermesSnapshot({
    hostUrl: '',
    bots: [],
    threads: [],
    messages: Object.fromEntries(Object.entries(previous.messages).filter(([id]) => id.startsWith('bot:native:'))),
    modelPicks: {},
    chatPreferences: {},
  });
}
