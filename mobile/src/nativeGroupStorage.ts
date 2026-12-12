import { File, Paths } from 'expo-file-system';
import type { Message, Thread } from './data';

const FILE_NAME = 'native-groups-v1.json';
let storageQueue: Promise<unknown> = Promise.resolve();
const removedGroupIds = new Set<string>();

export type NativeGroupSnapshot = {
  threads: Thread[];
  messages: Record<string, Message[]>;
};

function file(): File {
  return new File(Paths.document, FILE_NAME);
}

export async function readNativeGroupSnapshot(): Promise<NativeGroupSnapshot> {
  const operation = storageQueue.then(async () => {
    try {
      const target = file();
      if (!target.exists) return { threads: [], messages: {} };
      const value = JSON.parse(await target.text()) as Partial<NativeGroupSnapshot>;
      return {
        threads: Array.isArray(value.threads) ? value.threads : [],
        messages: value.messages && typeof value.messages === 'object' ? value.messages : {},
      };
    } catch {
      return { threads: [], messages: {} };
    }
  });
  storageQueue = operation.catch(() => undefined);
  return operation;
}

export async function writeNativeGroupSnapshot(snapshot: NativeGroupSnapshot): Promise<void> {
  const operation = storageQueue.then(async () => {
    const destination = file();
    const temporary = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
    let previous: NativeGroupSnapshot = { threads: [], messages: {} };
    try {
      if (destination.exists) previous = JSON.parse(await destination.text()) as NativeGroupSnapshot;
    } catch { /* Replace a damaged snapshot with the next valid write. */ }
    const incomingIds = new Set(snapshot.threads.map(thread => thread.id));
    incomingIds.forEach(id => removedGroupIds.delete(id));
    const merged: NativeGroupSnapshot = {
      threads: [...snapshot.threads, ...previous.threads.filter(thread => !incomingIds.has(thread.id) && !removedGroupIds.has(thread.id))],
      messages: { ...Object.fromEntries(Object.entries(previous.messages).filter(([id]) => !removedGroupIds.has(id))), ...snapshot.messages },
    };
    await temporary.write(JSON.stringify(merged));
    await temporary.move(destination, { overwrite: true });
  });
  storageQueue = operation.catch(() => undefined);
  await operation;
}

export async function removeNativeGroupSnapshot(threadId: string): Promise<void> {
  removedGroupIds.add(threadId);
  const operation = storageQueue.then(async () => {
    const destination = file();
    if (!destination.exists) return;
    let snapshot: NativeGroupSnapshot;
    try { snapshot = JSON.parse(await destination.text()) as NativeGroupSnapshot; }
    catch { return; }
    const next: NativeGroupSnapshot = {
      threads: snapshot.threads.filter(thread => thread.id !== threadId),
      messages: { ...snapshot.messages },
    };
    delete next.messages[threadId];
    const temporary = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
    await temporary.write(JSON.stringify(next));
    await temporary.move(destination, { overwrite: true });
  });
  storageQueue = operation.catch(() => undefined);
  await operation;
}
