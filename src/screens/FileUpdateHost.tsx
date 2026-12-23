import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  BOTH_CANCEL,
  BOTH_CHANGED_BODY,
  BOTH_CHANGED_TITLE,
  BOTH_KEEP_LOCAL,
  BOTH_REPLACE,
  BOTH_SAVE_AS_THEN_REPLACE,
  DISCARD_CONFIRM_BODY,
  DISCARD_CONFIRM_CANCEL,
  DISCARD_CONFIRM_REPLACE,
  DISCARD_CONFIRM_TITLE,
  FILE_CHANGED_BODY,
  FILE_CHANGED_CANCEL,
  FILE_CHANGED_REPLACE,
  FILE_CHANGED_TITLE,
  FILE_UPDATE_BUTTON,
  FILE_UPDATE_HINT_CLOSE_ARIA,
  FILE_UPDATE_HINT_TEXT,
  FILE_UPDATE_NOT_FOUND,
  FILE_UPDATE_NOT_REMEMBERED_ASK,
  FILE_UPDATE_PERMISSION_DENIED,
  FILE_UPDATE_PICK,
  FILE_UPDATE_PICK_CANCEL,
  FILE_UPDATE_READ_FAILED,
  FILE_UPDATE_REPLACED,
  FILE_UPDATE_REPLACE_FAILED,
  FILE_UPDATE_UNSAVED_NEW,
  FILE_UPDATE_UP_TO_DATE,
  FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY,
} from '../copy/fileUpdateCopy';
import { pickExistingDatabase } from '../db/browserDisk';
import type { BothChoice, FileCheckMode, FileCheckOutcome, FileCheckUi } from '../state/fileUpdateCheck';
import { useSample } from '../state/sampleStore';

/** 比對結果要跟使用者說的那一句；不需要說的（安靜開稿、使用者自己取消）回 null。 */
export function outcomeMessage(outcome: FileCheckOutcome): string | null {
  switch (outcome.kind) {
    case 'up-to-date':
      return outcome.localDirty ? FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY : FILE_UPDATE_UP_TO_DATE;
    case 'replaced':
      return FILE_UPDATE_REPLACED;
    case 'not-found':
      return FILE_UPDATE_NOT_FOUND;
    case 'permission-denied':
      return FILE_UPDATE_PERMISSION_DENIED;
    case 'unsaved-new':
      return FILE_UPDATE_UNSAVED_NEW;
    case 'read-failed':
      return FILE_UPDATE_READ_FAILED;
    case 'replace-failed':
      return FILE_UPDATE_REPLACE_FAILED;
    default:
      return null;
  }
}

type Step = 'replace' | 'both' | 'discard' | 'pick';

interface DialogButton {
  label: string;
  testId: string;
  tone: 'primary' | 'secondary' | 'danger';
  value: unknown;
}

const DIALOGS: Record<Step, { title: string; body: string; buttons: DialogButton[]; cancelValue: unknown }> = {
  replace: {
    title: FILE_CHANGED_TITLE,
    body: FILE_CHANGED_BODY,
    buttons: [
      { label: FILE_CHANGED_REPLACE, testId: 'file-update-replace', tone: 'primary', value: true },
      { label: FILE_CHANGED_CANCEL, testId: 'file-update-cancel', tone: 'secondary', value: false },
    ],
    cancelValue: false,
  },
  both: {
    title: BOTH_CHANGED_TITLE,
    body: BOTH_CHANGED_BODY,
    buttons: [
      { label: BOTH_KEEP_LOCAL, testId: 'file-update-keep', tone: 'primary', value: 'keep' },
      { label: BOTH_SAVE_AS_THEN_REPLACE, testId: 'file-update-save-as', tone: 'secondary', value: 'save-as-then-replace' },
      { label: BOTH_REPLACE, testId: 'file-update-discard', tone: 'danger', value: 'replace' },
      { label: BOTH_CANCEL, testId: 'file-update-cancel', tone: 'secondary', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  },
  discard: {
    title: DISCARD_CONFIRM_TITLE,
    body: DISCARD_CONFIRM_BODY,
    buttons: [
      { label: DISCARD_CONFIRM_REPLACE, testId: 'file-update-discard-confirm', tone: 'danger', value: true },
      { label: DISCARD_CONFIRM_CANCEL, testId: 'file-update-discard-cancel', tone: 'secondary', value: false },
    ],
    cancelValue: false,
  },
  pick: {
    title: FILE_UPDATE_NOT_REMEMBERED_ASK,
    body: '',
    buttons: [
      { label: FILE_UPDATE_PICK, testId: 'file-update-pick', tone: 'primary', value: true },
      { label: FILE_UPDATE_PICK_CANCEL, testId: 'file-update-pick-cancel', tone: 'secondary', value: false },
    ],
    cancelValue: false,
  },
};

export function FileUpdateDialog(props: { step: Step; onAnswer: (value: unknown) => void }) {
  const { step, onAnswer } = props;
  const spec = DIALOGS[step];
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [step]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onAnswer(spec.cancelValue);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAnswer, spec]);
  return (
    <div className="sheet-backdrop duplicate-open-backdrop" role="presentation" onClick={() => onAnswer(spec.cancelValue)}>
      <div
        ref={ref}
        tabIndex={-1}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-update-title"
        aria-describedby={spec.body ? 'file-update-body' : undefined}
        data-testid="file-update-dialog"
        data-step={step}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="file-update-title">{spec.title}</h2>
        {spec.body ? <p id="file-update-body">{spec.body}</p> : null}
        <div className="dialog-actions delete-actions">
          {spec.buttons.map((button) => (
            <button
              key={button.testId}
              type="button"
              className={`button ${button.tone}`}
              data-testid={button.testId}
              onClick={() => onAnswer(button.value)}
            >
              {button.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface FileUpdateContextValue {
  /** 點「最近開啟的稿子」時：安靜比對；結果該說的話會自己跳提示。 */
  checkOnOpen: (projectId: string) => Promise<void>;
  /** 按「檢查稿件更新」。 */
  checkNow: (projectId: string) => Promise<void>;
  checking: boolean;
}

const FileUpdateContext = createContext<FileUpdateContextValue>({
  checkOnOpen: async () => undefined,
  checkNow: async () => undefined,
  checking: false,
});

export function useFileUpdate(): FileUpdateContextValue {
  return useContext(FileUpdateContext);
}

export function FileUpdateProvider(props: { children: ReactNode }) {
  const { actions } = useSample();
  const location = useLocation();
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [step, setStep] = useState<Step | null>(null);
  const resolveRef = useRef<((value: unknown) => void) | null>(null);
  const cancelValueRef = useRef<unknown>(false);
  const [hintProjectId, setHintProjectId] = useState<string | null>(null);

  const ask = useCallback(
    <T,>(next: Step): Promise<T> =>
      new Promise<T>((resolve) => {
        resolveRef.current = resolve as (value: unknown) => void;
        cancelValueRef.current = DIALOGS[next].cancelValue;
        setStep(next);
      }),
    [],
  );
  const answer = useCallback((value: unknown) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setStep(null);
    resolve?.(value);
  }, []);
  // 離開時還開著視窗，當作取消（選擇題回「取消」那一項），不留懸空的等待。
  useEffect(
    () => () => {
      resolveRef.current?.(cancelValueRef.current);
    },
    [],
  );

  const ui = useMemo<FileCheckUi>(
    () => ({
      confirmReplace: () => ask<boolean>('replace'),
      chooseBoth: () => ask<BothChoice>('both'),
      confirmDiscard: () => ask<boolean>('discard'),
      askPickFile: () => ask<boolean>('pick'),
      pickFile: async () => {
        try {
          const picked = await pickExistingDatabase();
          return picked ? picked.file : null;
        } catch {
          return null;
        }
      },
    }),
    [ask],
  );

  const run = useCallback(
    async (projectId: string, mode: FileCheckMode): Promise<FileCheckOutcome> => {
      if (checkingRef.current) return { kind: 'cancelled' };
      checkingRef.current = true;
      setChecking(true);
      try {
        const outcome = await actions.checkFileUpdate({ projectId, mode, ui });
        if (outcome.kind === 'needs-permission') setHintProjectId(projectId);
        else setHintProjectId((current) => (current === projectId ? null : current));
        const message = outcomeMessage(outcome);
        // 開稿時安靜比對：沒變、沒原檔都不打擾；原檔找不到之類的才說一聲。
        if (message && !(mode === 'quiet' && outcome.kind === 'up-to-date')) actions.toast(message);
        return outcome;
      } catch {
        actions.toast(FILE_UPDATE_READ_FAILED);
        return { kind: 'read-failed' };
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [actions, ui],
  );

  const value = useMemo<FileUpdateContextValue>(
    () => ({
      checkOnOpen: async (projectId) => {
        await run(projectId, 'quiet');
      },
      checkNow: async (projectId) => {
        await run(projectId, 'manual');
      },
      checking,
    }),
    [run, checking],
  );

  const onProject = hintProjectId !== null && location.pathname.startsWith(`/p/${hintProjectId}`);
  return (
    <FileUpdateContext.Provider value={value}>
      {props.children}
      {onProject ? (
        <div className="toast file-update-hint" role="status" data-testid="file-update-hint">
          <span className="file-update-hint-text">{FILE_UPDATE_HINT_TEXT}</span>
          <button
            type="button"
            className="button primary"
            data-testid="file-update-hint-check"
            disabled={checking}
            onClick={() => void run(hintProjectId, 'manual')}
          >
            {FILE_UPDATE_BUTTON}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={FILE_UPDATE_HINT_CLOSE_ARIA}
            data-testid="file-update-hint-close"
            onClick={() => setHintProjectId(null)}
          >
            ×
          </button>
        </div>
      ) : null}
      {step ? <FileUpdateDialog step={step} onAnswer={answer} /> : null}
    </FileUpdateContext.Provider>
  );
}
