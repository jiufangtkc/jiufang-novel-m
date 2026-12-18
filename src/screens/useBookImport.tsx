import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  BOOK_IMPORT_BACK_HOW,
  BOOK_IMPORT_BACK_PLACE,
  BOOK_IMPORT_BACK_PLAIN,
  BOOK_IMPORT_EMPTY_BAR,
  BOOK_IMPORT_MERGE_BAR,
  BOOK_IMPORT_PICK_AGAIN,
  BOOK_IMPORT_UNCHANGED,
  BOOK_IMPORT_UNREADABLE,
  IMPORT_CANCEL_BUTTON,
  IMPORT_DIALOG_TITLE,
  IMPORT_TEXT_STORAGE_FAIL,
  bookImportAtBar,
  bookImportStepLabel,
} from '../copy/userFacing';
import type { DemoProject } from '../data/demo';
import {
  buildPlaceGroups,
  findPlaceOption,
  isBlankBook,
  mergeHead,
  mergeTail,
  singleSeparateOption,
  type PlaceOption,
} from '../domain/bookImport';
import { writingOrder } from '../domain/chapterOps';
import { useLayout } from '../layout';
import { useSample, wholeTextImportChapters, type TextImportPreview } from '../state/sampleStore';
import { ImportTextDialog, type BookImportView, type ImportDialogStep } from './ImportTextDialog';

interface BookImportSession {
  filename: string;
  /** 已解碼、統一換行的全文。 */
  text: string;
  step: ImportDialogStep;
  placeId: string;
  how: 'merge' | 'separate';
  example: string;
  preview: TextImportPreview | null;
}

/**
 * WO-170：書內匯入文字檔的介面邏輯（選檔 → 插在哪裡／怎麼放 → 章名例子 → 預覽 → 確定）。
 * - pick 要在按鈕的點擊裡直接呼叫（系統選檔需要使用者手勢）；取消選檔什麼都不做、不顯示提示。
 * - 讀不出來：顯示小視窗「這個文字檔讀不出來…」，稿子完全沒動。
 * - 預覽階段不改稿子、不記次數；關閉視窗不匯入。
 * - 確定才呼叫 actions.importIntoBook；完成提示與「復原」由寫作畫面讀 state.bookImportUndo 顯示。
 * 單篇：預設合併進同一篇（保持單篇）；另外放成新的章會變成長篇，預覽先提醒。
 */
export function useBookImport(input: {
  project: DemoProject;
  /** 確定匯入前，把正文框裡還沒送出的字先送出（接在最後面才不會漏字）。 */
  beforeCommit: () => void;
  /** 匯入或復原改了單篇正文後，讓正文框重新載入。 */
  onContentChanged: () => void;
}): {
  reading: boolean;
  open: boolean;
  pick: () => void;
  input: ReactElement;
  dialog: ReactElement | null;
} {
  const { project, beforeCommit, onContentChanged } = input;
  const { actions } = useSample();
  const { isAtLeastMedium } = useLayout();
  const inputRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [working, setWorking] = useState<'preview' | 'write' | null>(null);
  const [session, setSession] = useState<BookImportSession | null>(null);
  const [failed, setFailed] = useState(false);
  const runRef = useRef(0);
  const lockRef = useRef(false);

  const nodes = project.nodes;
  const blank = isBlankBook(nodes);
  const singleChapter = project.shape === 'single' ? writingOrder(nodes).find((node) => node.type === 'file') : undefined;
  const single = Boolean(singleChapter);
  const groups = useMemo(() => buildPlaceGroups(nodes), [nodes]);

  const pick = () => {
    if (reading || working !== null || session || failed) return;
    inputRef.current?.click();
  };

  const read = async (file: File) => {
    setReading(true);
    try {
      const result = await actions.readImportText(file);
      if (result.kind === 'unreadable') {
        setFailed(true);
        return;
      }
      runRef.current += 1;
      setSession({
        filename: file.name,
        text: result.text,
        step: single ? 'how' : 'place',
        placeId: 'end',
        how: 'merge',
        example: '',
        preview: null,
      });
    } catch {
      setFailed(true);
    } finally {
      setReading(false);
    }
  };

  const close = () => {
    if (lockRef.current) return;
    runRef.current += 1;
    setWorking(null);
    setSession(null);
  };

  const preview = async () => {
    if (!session || working !== null) return;
    const run = ++runRef.current;
    const { text, example } = session;
    setWorking('preview');
    try {
      const result = await actions.previewImportText(text, example);
      if (run !== runRef.current) return;
      setSession((current) => (current ? { ...current, step: 'preview', preview: result } : current));
    } catch {
      if (run !== runRef.current) return;
      setSession(null);
      setFailed(true);
    } finally {
      if (run === runRef.current) setWorking(null);
    }
  };

  const selectedOption = (current: BookImportSession): PlaceOption | null => {
    if (blank) return null;
    if (single && singleChapter) return singleSeparateOption(singleChapter.id);
    return findPlaceOption(nodes, current.placeId) ?? findPlaceOption(nodes, 'end');
  };

  const commit = async (mode: 'preview' | 'whole' | 'merge') => {
    if (!session || lockRef.current) return;
    const chapters = mode === 'merge' ? null : mode === 'whole' ? wholeTextImportChapters(session.text) : session.preview?.chapters;
    if (mode !== 'merge' && !chapters) return;
    lockRef.current = true;
    runRef.current += 1;
    setWorking('write');
    try {
      beforeCommit();
      const outcome = await actions.importIntoBook({
        projectId: project.id,
        mode:
          mode === 'merge'
            ? { kind: 'merge', text: session.text }
            : { kind: 'chapters', chapters: chapters!, place: selectedOption(session) },
      });
      setSession(null);
      if (outcome.kind === 'storage-failed') {
        // 暫存沒寫成功：稿子維持匯入前、沒有「已匯入」、不計次，只告訴作者這次沒有匯入。
        actions.toast(IMPORT_TEXT_STORAGE_FAIL);
      } else if (outcome.kind === 'imported' && mode === 'merge') {
        onContentChanged();
      }
    } finally {
      lockRef.current = false;
      setWorking(null);
    }
  };

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".txt,text/plain"
      hidden
      data-testid="book-import-input"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        // 取消選檔不會有檔案，什麼都不做、不顯示提示。
        if (!file || reading || working !== null || session) return;
        void read(file);
      }}
    />
  );

  let dialog: ReactElement | null = null;
  if (session) {
    const option = selectedOption(session);
    const separate = single && session.how === 'separate';
    const merge = single && session.how === 'merge';
    const total = merge ? 3 : 4;
    const stepNumber = session.step === 'place' || session.step === 'how' ? 2 : 3 + (session.step === 'preview' ? 1 : 0);
    const bar =
      session.step === 'merge'
        ? BOOK_IMPORT_MERGE_BAR
        : blank
          ? BOOK_IMPORT_EMPTY_BAR
          : option
            ? bookImportAtBar(option.barLabel)
            : null;
    const backStepLabel = single ? BOOK_IMPORT_BACK_HOW : blank ? BOOK_IMPORT_BACK_PLAIN : BOOK_IMPORT_BACK_PLACE;
    const book: BookImportView = {
      stepLabel: bookImportStepLabel(stepNumber, total),
      filename: session.filename,
      blank,
      groups,
      placeId: session.placeId,
      onPlaceId: (id) => setSession((current) => (current ? { ...current, placeId: id } : current)),
      how: session.how,
      onHow: (how) => setSession((current) => (current ? { ...current, how } : current)),
      bar: session.step === 'place' || session.step === 'how' ? null : bar,
      backLabel: backStepLabel,
      onBackStep: () =>
        setSession((current) =>
          current ? { ...current, step: single ? 'how' : 'place', preview: null } : current,
        ),
      becomesNovel: separate,
      mergeTail: singleChapter ? mergeTail(singleChapter.content ?? '') : '',
      mergeHead: mergeHead(session.text),
      onNext: () =>
        setSession((current) =>
          current ? { ...current, step: single && current.how === 'merge' ? 'merge' : 'example' } : current,
        ),
    };
    dialog = (
      <ImportTextDialog
        placement={isAtLeastMedium ? 'center' : 'sheet'}
        step={session.step}
        example={session.example}
        preview={session.preview}
        working={working}
        book={book}
        onExampleChange={(value) => setSession((current) => (current ? { ...current, example: value } : current))}
        onPreview={() => void preview()}
        onBack={() => setSession((current) => (current ? { ...current, step: 'example' } : current))}
        onConfirm={() => void commit(session.step === 'merge' ? 'merge' : 'preview')}
        onNoSplit={() => void commit('whole')}
        onClose={close}
      />
    );
  } else if (failed) {
    dialog = (
      <BookImportFailedDialog
        placement={isAtLeastMedium ? 'center' : 'sheet'}
        onRetry={() => {
          setFailed(false);
          inputRef.current?.click();
        }}
        onClose={() => setFailed(false)}
      />
    );
  }

  return { reading, open: session !== null || failed, pick, input: fileInput, dialog };
}

/** WO-170：檔案讀不出來的小視窗。不提記事本、不提編碼；稿子完全沒動。 */
function BookImportFailedDialog({
  placement,
  onRetry,
  onClose,
}: {
  placement: 'sheet' | 'center';
  onRetry: () => void;
  onClose: () => void;
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    retryRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop import-text-backdrop" role="presentation" onClick={onClose}>
      <div
        className={placement === 'sheet' ? 'sheet import-text-sheet' : 'dialog import-text-dialog'}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="book-import-failed-title"
        aria-describedby="book-import-failed-text"
        data-testid="book-import-failed"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="book-import-failed-title">{IMPORT_DIALOG_TITLE}</h2>
        <p id="book-import-failed-text" data-testid="book-import-failed-text">
          {BOOK_IMPORT_UNREADABLE}
        </p>
        <p className="hint" data-testid="book-import-failed-unchanged">
          {BOOK_IMPORT_UNCHANGED}
        </p>
        <div className="import-text-actions">
          <button ref={retryRef} type="button" className="button primary" data-testid="book-import-retry" onClick={onRetry}>
            {BOOK_IMPORT_PICK_AGAIN}
          </button>
          <button type="button" className="button secondary" data-testid="book-import-failed-cancel" onClick={onClose}>
            {IMPORT_CANCEL_BUTTON}
          </button>
        </div>
      </div>
    </div>
  );
}
