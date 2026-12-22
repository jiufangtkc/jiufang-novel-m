import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { openFileErrorMessage } from '../copy/userFacing';
import { canPickLocalFiles, OpenPickerUnavailableError } from '../db/browserDisk';
import { writePath } from '../domain/openManuscript';
import { dispatchOpen } from '../domain/openFileRoute';
import type { DuplicateChoice, DuplicateOpenInfo } from '../domain/duplicateOpen';
import { useSample } from '../state/sampleStore';
import { DuplicateOpenDialog } from './DuplicateOpenDialog';

export type OpenFileResult = 'opened' | 'cancelled' | 'failed';

/**
 * 首頁「開啟稿子」原本的做法抽出來共用（WO-111：歡迎導覽收尾「開始寫」也走這裡，不另造一套）。
 * - 支援開檔與存檔 picker（含 Windows 桌面，WO-177 起）：openWithPicker，記住原檔把手與指紋（之後可直接寫回、開稿比對原檔）。
 *   按取消（AbortError）安靜結束；選檔視窗叫不起來才退回 file input。
 * - 不支援（手機等）：點隱藏的 file input，選了 .db 交給 importFile。input 沒有原檔把手，第一次儲存會問存放位置。
 * - 分流集中在 domain/openFileRoute.ts 的 dispatchOpen。
 * - 打開就進寫作頁；打不開跳 OPEN_DB_FAIL。.db 用檔案自己的目標。
 * open 一定要在按鈕的點擊裡直接呼叫（系統選檔需要使用者手勢）。after 只用來通知結果（例如沒選檔就回首頁）。
 */
export function useOpenManuscriptFile(): {
  busy: boolean;
  open: (after?: (result: OpenFileResult) => void) => void;
  input: ReactElement;
} {
  const { actions } = useSample();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const afterRef = useRef<((result: OpenFileResult) => void) | null>(null);
  const busyRef = useRef(false);
  // WO-143：已經有同一本時的詢問。dup 有值才顯示視窗；開著時「開啟稿子」維持 busy。
  const [dup, setDup] = useState<DuplicateOpenInfo | null>(null);
  const dupResolveRef = useRef<((choice: DuplicateChoice) => void) | null>(null);
  const askDuplicate = (info: DuplicateOpenInfo): Promise<DuplicateChoice> =>
    new Promise<DuplicateChoice>((resolve) => {
      dupResolveRef.current = resolve;
      setDup(info);
    });
  const answerDuplicate = (choice: DuplicateChoice) => {
    const resolve = dupResolveRef.current;
    dupResolveRef.current = null;
    setDup(null);
    resolve?.(choice);
  };
  // 離開畫面時還開著視窗，就當作取消，不留懸空的等待。
  useEffect(
    () => () => {
      dupResolveRef.current?.('cancel');
      dupResolveRef.current = null;
    },
    [],
  );
  const begin = () => {
    busyRef.current = true;
    setBusy(true);
  };
  const end = () => {
    busyRef.current = false;
    setBusy(false);
  };

  const settle = (result: OpenFileResult) => {
    const after = afterRef.current;
    afterRef.current = null;
    after?.(result);
  };

  // 系統選檔按「取消」時 file input 會發 cancel（不支援的瀏覽器就不會通知，照舊停在原處）。
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onCancel = () => settle('cancelled');
    input.addEventListener('cancel', onCancel);
    return () => input.removeEventListener('cancel', onCancel);
  }, []);

  const open = (after?: (result: OpenFileResult) => void) => {
    // WO-121：讀取中不重複開選檔（按鈕改顯示 OPEN_FILE_BUSY）。
    if (busyRef.current) return;
    afterRef.current = after ?? null;
    dispatchOpen({
      canPick: canPickLocalFiles(),
      runPicker: () => {
        begin();
        // 這一行仍在點擊的同步段落裡：openWithPicker 第一步就是 showOpenFilePicker。
        void actions
          .openWithPicker({ askDuplicate })
          .then((opened) => {
            if (opened) {
              navigate(writePath(opened.id, opened.chapterId));
              settle('opened');
            } else {
              settle('cancelled');
            }
          })
          .catch((error) => {
            // WO-177：選檔視窗根本叫不起來時，才安全退回 file input（仍在點擊後不久的有效操作時機內）。
            if (error instanceof OpenPickerUnavailableError) {
              inputRef.current?.click();
              return;
            }
            actions.toast(openFileErrorMessage(error));
            settle('failed');
          })
          .finally(end);
      },
      clickInput: () => inputRef.current?.click(),
    });
  };

  const input = (
    <>
      {dup ? <DuplicateOpenDialog info={dup} onChoose={answerDuplicate} /> : null}
      <input
      ref={inputRef}
      type="file"
      accept=".db,application/octet-stream,application/x-sqlite3"
      hidden
      data-testid="open-db"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) {
          settle('cancelled');
          return;
        }
        begin();
        void actions
          .importFile(file, null, { askDuplicate })
          .then((opened) => {
            if (!opened) {
              // WO-143：在「已經有了」的視窗按了取消：什麼都沒改，當作取消。
              settle('cancelled');
              return;
            }
            navigate(writePath(opened.id, opened.chapterId));
            settle('opened');
          })
          .catch((error) => {
            actions.toast(openFileErrorMessage(error));
            settle('failed');
          })
          .finally(end);
      }}
      />
    </>
  );

  return { busy, open, input };
}
