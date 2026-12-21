import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  TERM_AUTOCOMPLETE_BAR_ARIA,
  termCompleteAria,
  termViewAria,
  termViewLabel,
} from '../copy/termAutocompleteCopy';
import {
  getSharedTermAutocompleteIndex,
  readAutocompleteCardsSource,
  type AutocompleteMatch,
} from '../domain/termAutocomplete';
import { keepBodyFocusOnPointerDown } from '../editor/bodyFocusGuard';
import {
  bindTermAutocompleteTextarea,
  createTermAutocompleteStore,
  TERM_AUTOCOMPLETE_BAR_TESTID,
  type TermAutocompleteController,
} from '../editor/termAutocompleteStore';
import { applyTermCompletion } from '../editor/termInsert';
import { useProject, useSample } from '../state/sampleStore';
import './termAutocompleteBar.css';

export interface TermAutocompleteBarProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  projectId: string;
  isComposingRef: RefObject<boolean>;
  /** 卡片編輯中（正文唯讀）或搜尋標示模式時為 true，停用且不顯示。 */
  disabled: boolean;
  onFallbackInputRef: RefObject<((selection: { start: number; end: number }) => void) | null>;
  onOpenCard: (target: { categoryId: string; cardId: string }) => void;
  /** WO-173：補全插字之前通知正文，讓這次補全在 undo 紀錄裡獨立成一步（主要路徑與後備路徑都一樣）。 */
  onBeforeComplete?: () => void;
  /** 僅供靜態輸出測試指定初始比對狀態；一般執行期不傳。 */
  initialMatch?: AutocompleteMatch;
}

/**
 * WO-146：專有名詞自動補全與「看這張卡」提示列。
 * 放在全形標點列同一排（正文下方、鍵盤上方），平常不佔高度；
 * 提示狀態存在獨立外部 store，打字與候選變化只重畫此小元件，不讓 EditorPane 重畫。
 */
export function TermAutocompleteBar({
  textareaRef,
  projectId,
  isComposingRef,
  disabled,
  onFallbackInputRef,
  onOpenCard,
  onBeforeComplete,
  initialMatch,
}: TermAutocompleteBarProps) {
  const { state } = useSample();
  const project = useProject(projectId);
  const { cards, categoryOrder, categoriesMeta } = readAutocompleteCardsSource(
    state,
    projectId,
    project,
  );

  const index = getSharedTermAutocompleteIndex(cards, categoryOrder, categoriesMeta);
  const indexRef = useRef(index);
  indexRef.current = index;

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const storeRef = useRef<ReturnType<typeof createTermAutocompleteStore> | null>(null);
  if (!storeRef.current) storeRef.current = createTermAutocompleteStore(initialMatch);
  const store = storeRef.current;

  const controllerRef = useRef<TermAutocompleteController | null>(null);

  const match = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => initialMatch ?? store.getSnapshot(),
  );

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || typeof document === 'undefined') return;
    const controller = bindTermAutocompleteTextarea({
      textarea,
      doc: document,
      store,
      getIndex: () => indexRef.current,
      isComposing: () => Boolean(isComposingRef.current),
      isDisabled: () => disabledRef.current,
    });
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      controller.dispose();
    };
  }, [textareaRef, store, isComposingRef]);

  useEffect(() => {
    controllerRef.current?.syncDisabled(disabled);
  }, [disabled]);

  useEffect(() => {
    controllerRef.current?.refresh();
  }, [index]);

  if (disabled || match.kind === 'none') return null;

  const guard = (event: ReactPointerEvent<HTMLButtonElement>) => {
    keepBodyFocusOnPointerDown(textareaRef.current, event);
    event.preventDefault();
  };
  const noSteal = {
    onPointerDown: guard,
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
  };

  const handleComplete = (title: string, matchedLength: number, matchedPrefix: string) => {
    const target = textareaRef.current;
    onBeforeComplete?.();
    const result = applyTermCompletion(
      { title, matchedLength, matchedPrefix },
      {
        target,
        isComposing: () => Boolean(isComposingRef.current),
        isFocused: () =>
          Boolean(target && typeof document !== 'undefined' && document.activeElement === target),
        execInsert:
          typeof document !== 'undefined' && typeof document.execCommand === 'function'
            ? (text) => document.execCommand('insertText', false, text)
            : undefined,
        onFallbackInput: (selection) => {
          onFallbackInputRef.current?.(selection);
        },
      },
    );
    if (result === 'inserted' || result === 'stale') {
      controllerRef.current?.refresh();
    }
  };

  return (
    <div
      className="term-autocomplete-bar"
      role="toolbar"
      aria-label={TERM_AUTOCOMPLETE_BAR_ARIA}
      data-testid={TERM_AUTOCOMPLETE_BAR_TESTID}
      data-mode={match.kind}
    >
      <div className="term-autocomplete-scroll">
        <div className="term-autocomplete-track">
          {match.kind === 'complete'
            ? match.candidates.map((item) => (
                <button
                  key={item.cardId}
                  type="button"
                  className="term-chip"
                  aria-label={termCompleteAria(item.displayLabel)}
                  data-testid="term-complete-chip"
                  data-card-id={item.cardId}
                  {...noSteal}
                  onClick={() =>
                    handleComplete(item.title, match.matchedLength, match.matchedPrefix)
                  }
                >
                  {item.displayLabel}
                </button>
              ))
            : match.cards.map((item) => (
                <button
                  key={item.cardId}
                  type="button"
                  className="term-chip is-view"
                  aria-label={termViewAria(item.displayLabel)}
                  data-testid="term-view-chip"
                  data-card-id={item.cardId}
                  {...noSteal}
                  onClick={() =>
                    onOpenCard({ categoryId: item.categoryId, cardId: item.cardId })
                  }
                >
                  {termViewLabel(item.displayLabel)}
                </button>
              ))}
        </div>
      </div>
    </div>
  );
}
