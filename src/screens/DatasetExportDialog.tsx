import { useEffect, useReducer, useRef } from 'react';
import {
  DATASET_EXPORT_TITLE,
  DATASET_FORMAT_WIKI,
  DATASET_FORMAT_WORD,
  DATASET_FORMAT_XLSX,
  DATASET_NO_CARDS,
  DATASET_PICKER_TITLE,
  DATASET_SCOPE_ALL,
  DATASET_SCOPE_SELECTED,
  DATASET_SELECTED_NO_CARDS,
  datasetCategoryLabel,
  datasetSelectionSummary,
} from '../copy/datasetExportCopy';
import {
  EXPORT_CANCEL,
  EXPORT_CONFIRM,
  EXPORT_DEVICE_FAIL,
  EXPORT_FORMAT_LEGEND,
  EXPORT_PICKER_CANCEL,
  EXPORT_PICKER_DONE,
  EXPORT_READY_HINT,
  EXPORT_SAVE_FILE,
  EXPORT_SCOPE_LEGEND,
  EXPORT_SELECT_ALL,
  EXPORT_SELECT_NONE,
  EXPORT_WORKING,
} from '../copy/userFacing';
import type { DatasetCategoryOption, DatasetFormat, DatasetScope } from '../domain/datasetExport';
import type { DatasetExportOutcome, DatasetExportRequest, PreparedDataset } from '../state/sampleStore';
import {
  datasetDialogReducer,
  datasetExportDisabled,
  datasetStandingMessage,
  initialDatasetDialogState,
  type DatasetDialogEvent,
  type DatasetDialogState,
} from './datasetExportDialogModel';
import './importExport.css';

const MESSAGE_TEXT = {
  'no-cards': DATASET_NO_CARDS,
  'selected-no-cards': DATASET_SELECTED_NO_CARDS,
  'device-fail': EXPORT_DEVICE_FAIL,
} as const;

/**
 * WO-153：檔案頁「匯出資料集」打開的選單（決-1：獨立選單，不塞進「匯出稿子」）。
 * 沿用匯出選單的版型：上方可捲動內容，下方固定操作列；自選分類在同一個框裡切換畫面。
 */
export function DatasetExportDialog({
  projectId,
  categories,
  onClose,
  onExport,
  initialState,
}: {
  projectId: string;
  categories: readonly DatasetCategoryOption[];
  onClose: () => void;
  onExport: (
    request: DatasetExportRequest,
    options: { prepared?: PreparedDataset; isCancelled: () => boolean },
  ) => Promise<DatasetExportOutcome>;
  /** 測試用：直接放入某個畫面狀態。 */
  initialState?: Partial<DatasetDialogState>;
}) {
  const [state, send] = useReducer(datasetDialogReducer, initialState, (overrides) =>
    initialDatasetDialogState(categories, overrides),
  );
  const cancelledRef = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  useEffect(() => {
    send({ type: 'sync-categories', options: categories });
  }, [categories]);

  useEffect(() => {
    titleRef.current?.focus();
  }, [state.view]);

  const close = () => {
    cancelledRef.current = true;
    onClose();
  };

  const runExport = async (prepared?: PreparedDataset) => {
    if (state.busy) return;
    if (!prepared && datasetExportDisabled(state, categories)) return;
    send({ type: 'start' });
    const outcome = await onExport(
      { projectId, format: state.format, scope: state.scope, selected: state.selected },
      { prepared, isCancelled: () => cancelledRef.current },
    );
    if (cancelledRef.current) return;
    if (outcome.kind === 'delivered') {
      send({ type: 'finish', outcome: 'delivered' });
      onClose();
      return;
    }
    if (outcome.kind === 'needs-gesture') {
      send({ type: 'finish', outcome: 'needs-gesture', prepared: outcome.prepared });
      return;
    }
    send({ type: 'finish', outcome: outcome.kind });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (state.view === 'picker') send({ type: 'picker-cancel' });
    else if (!state.busy) close();
  };

  return (
    <div className="export-dialog-backdrop" role="presentation" data-testid="dataset-dialog-backdrop">
      <div
        className="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dataset-dialog-title"
        data-testid={state.view === 'menu' ? 'dataset-dialog' : 'dataset-picker'}
        onKeyDown={onKeyDown}
      >
        {state.view === 'menu' ? (
          <DatasetMenu state={state} categories={categories} titleRef={titleRef} send={send} />
        ) : (
          <DatasetPicker state={state} categories={categories} titleRef={titleRef} send={send} />
        )}
        <div className="export-dialog-actions" data-testid="dataset-dialog-actions">
          {state.view === 'menu' ? (
            <>
              <button
                type="button"
                className="button secondary"
                data-testid="dataset-cancel"
                disabled={state.busy}
                onClick={close}
              >
                {EXPORT_CANCEL}
              </button>
              {state.prepared ? (
                <button
                  type="button"
                  className="button primary"
                  data-testid="dataset-save-file"
                  disabled={state.busy}
                  aria-busy={state.busy ? 'true' : undefined}
                  onClick={() => void runExport(state.prepared ?? undefined)}
                >
                  {EXPORT_SAVE_FILE}
                </button>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  data-testid="dataset-confirm"
                  disabled={datasetExportDisabled(state, categories)}
                  aria-busy={state.busy ? 'true' : undefined}
                  onClick={() => void runExport()}
                >
                  {EXPORT_CONFIRM}
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                className="button secondary"
                data-testid="dataset-picker-cancel"
                onClick={() => send({ type: 'picker-cancel' })}
              >
                {EXPORT_PICKER_CANCEL}
              </button>
              <button
                type="button"
                className="button primary"
                data-testid="dataset-picker-done"
                disabled={state.draft.size === 0}
                onClick={() => send({ type: 'picker-done' })}
              >
                {EXPORT_PICKER_DONE}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type Send = (event: DatasetDialogEvent) => void;

function DatasetMenu({
  state,
  categories,
  titleRef,
  send,
}: {
  state: DatasetDialogState;
  categories: readonly DatasetCategoryOption[];
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  send: Send;
}) {
  const message = datasetStandingMessage(state, categories);
  const formats: Array<{ value: DatasetFormat; label: string }> = [
    { value: 'word', label: DATASET_FORMAT_WORD },
    { value: 'wiki', label: DATASET_FORMAT_WIKI },
    { value: 'xlsx', label: DATASET_FORMAT_XLSX },
  ];
  const scopes: Array<{ value: DatasetScope; label: string }> = [
    { value: 'all', label: DATASET_SCOPE_ALL },
    { value: 'selected', label: DATASET_SCOPE_SELECTED },
  ];
  return (
    <div className="export-dialog-body" data-testid="dataset-dialog-body">
      <h2 id="dataset-dialog-title" ref={titleRef} tabIndex={-1}>
        {DATASET_EXPORT_TITLE}
      </h2>
      <fieldset className="export-fieldset" disabled={state.busy}>
        <legend>{EXPORT_FORMAT_LEGEND}</legend>
        {formats.map((item) => (
          <label key={item.value} className="export-choice" data-testid={`dataset-format-${item.value}`}>
            <input
              type="radio"
              name="dataset-format"
              value={item.value}
              checked={state.format === item.value}
              onChange={() => send({ type: 'format', format: item.value })}
            />
            <span>{item.label}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="export-fieldset" disabled={state.busy}>
        <legend>{EXPORT_SCOPE_LEGEND}</legend>
        {scopes.map((item) => (
          <label key={item.value} className="export-choice" data-testid={`dataset-scope-${item.value}`}>
            <input
              type="radio"
              name="dataset-scope"
              value={item.value}
              checked={state.scope === item.value}
              onChange={() => send({ type: 'scope', scope: item.value })}
            />
            <span>{item.label}</span>
          </label>
        ))}
        {state.scope === 'selected' ? (
          <button
            type="button"
            className="export-pick-row"
            data-testid="dataset-open-picker"
            onClick={() => send({ type: 'open-picker' })}
          >
            <strong>{DATASET_PICKER_TITLE}</strong>
            <small data-testid="dataset-selection-summary">{datasetSelectionSummary(state.selected.size)}</small>
          </button>
        ) : null}
      </fieldset>
      <p className="export-status" aria-live="polite" data-testid="dataset-status">
        {state.busy ? EXPORT_WORKING : state.prepared ? EXPORT_READY_HINT : ''}
      </p>
      {message && message !== 'empty-selection' ? (
        <p
          className={`export-message${message === 'device-fail' ? ' is-error' : ''}`}
          role={message === 'device-fail' ? 'alert' : 'status'}
          data-testid="dataset-message"
        >
          {MESSAGE_TEXT[message]}
        </p>
      ) : null}
    </div>
  );
}

function DatasetPicker({
  state,
  categories,
  titleRef,
  send,
}: {
  state: DatasetDialogState;
  categories: readonly DatasetCategoryOption[];
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  send: Send;
}) {
  return (
    <div className="export-dialog-body" data-testid="dataset-picker-body">
      <h2 id="dataset-dialog-title" ref={titleRef} tabIndex={-1}>
        {DATASET_PICKER_TITLE}
      </h2>
      <div className="export-picker-tools">
        <button
          type="button"
          className="button secondary"
          data-testid="dataset-select-all"
          onClick={() => send({ type: 'select-all', options: categories })}
        >
          {EXPORT_SELECT_ALL}
        </button>
        <button type="button" className="button secondary" data-testid="dataset-select-none" onClick={() => send({ type: 'select-none' })}>
          {EXPORT_SELECT_NONE}
        </button>
      </div>
      <p className="export-message" role="status" data-testid="dataset-picker-summary">
        {datasetSelectionSummary(state.draft.size)}
      </p>
      <ul className="export-tree" data-testid="dataset-tree">
        {categories.map((item) => {
          const checked = state.draft.has(item.id);
          const label = datasetCategoryLabel(item.name, item.count);
          return (
            <li
              key={item.id}
              className="export-tree-row"
              data-testid={`dataset-row-${item.id}`}
              data-check={checked ? 'checked' : 'unchecked'}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={checked ? 'true' : 'false'}
                className={`export-check is-${checked ? 'checked' : 'unchecked'}`}
                data-testid={`dataset-check-${item.id}`}
                aria-label={label}
                onClick={() => send({ type: 'toggle', id: item.id })}
              >
                <span className="export-check-box" aria-hidden="true">
                  {checked ? '✓' : ''}
                </span>
                <span className="export-node-title" aria-hidden="true">
                  {label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
