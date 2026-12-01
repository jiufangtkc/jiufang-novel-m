import { writeBookBytes, type WriteBookBytesArgs } from './bookWrite';

/** WO-147 M1：背景執行緒。收到整本資料，寫好位元組後送回（轉移所有權，不再複製）。 */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ id: number; args: WriteBookBytesArgs }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = async (event) => {
  const { id, args } = event.data;
  try {
    const bytes = await writeBookBytes(...args);
    scope.postMessage({ id, bytes }, [bytes.buffer as ArrayBuffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
