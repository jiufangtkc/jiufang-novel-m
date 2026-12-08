import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAVE_HANDED_OFF_SHARE_TOAST } from '../copy/userFacing';
import type { DeliveryEnv } from '../db/fileDelivery';
import { createMemoryTargetStore } from '../db/fileTarget';
import { forgetOpenFile } from '../db/openFileMemory';
import { shareDatabase } from '../db/library';
import type { SaveEnvironment } from '../db/saveProject';
import { createState, reduce, runSaveProjectAs, type Action, type SampleState } from './sampleStore';

// WO-160：九方 2026-12-05 定案——手機用分享選單另存，照算「已另存」，
// 提示照實說「已交給分享選單，請確認已存到想放的位置」；在分享選單按取消就不算。

afterEach(() => {
  vi.restoreAllMocks();
});

let seq = 0;

function makeNewDraftState(nowMs = Date.parse('2026-12-08T11:30:00+08:00')): {
  state: SampleState;
  projectId: string;
} {
  seq += 1;
  let state = createState(new Date(nowMs));
  const projectId = `p-wo160-${seq}`;
  forgetOpenFile(projectId);
  state = reduce(state, {
    type: 'add-project',
    id: projectId,
    title: '【範例】分享另存測試',
    shape: 'novel',
    startedMs: nowMs,
  });
  state = reduce(state, { type: 'focus-project', id: projectId });
  state = reduce(state, { type: 'toast', message: null });
  return { state, projectId };
}

/** 手機觸控裝置的分享環境：只走分享選單，不准降級成下載。 */
function touchShareEnv(share: (data: ShareData) => Promise<void>): DeliveryEnv {
  return {
    share,
    canShare: () => true,
    createObjectURL: () => 'blob:unused',
    revokeObjectURL: () => undefined,
    createLink: () => {
      throw new Error('手機分享路徑不該改走下載');
    },
    schedule: () => undefined,
    pointerFine: () => false,
    pointerCoarse: () => true,
    maxTouchPoints: () => 5,
  };
}

function mobileSaveEnv(share: (data: ShareData) => Promise<void>): SaveEnvironment {
  return {
    canPickFiles: false,
    targets: createMemoryTargetStore(),
    verify: async () => undefined,
    pickSaveLocation: async () => {
      throw new Error('手機路徑不該開系統存檔視窗');
    },
    share: async (name, bytes) => shareDatabase(name, bytes, touchShareEnv(share)),
  };
}

describe('WO-160 分享另存的說法（九方 2026-12-05 定案）', () => {
  it('分享句一字不差', () => {
    expect(SAVE_HANDED_OFF_SHARE_TOAST).toBe('已交給分享選單，請確認已存到想放的位置');
  });

  it('手機分享選單選好：結果為分享交付、記下另存時間、提示是定案分享句', async () => {
    let { state, projectId } = makeNewDraftState();
    const actions: Action[] = [];
    const dispatch = (action: Action) => {
      actions.push(action);
      state = reduce(state, action);
    };
    let shareCalls = 0;

    const result = await runSaveProjectAs({
      state,
      project: state.projects.find((p) => p.id === projectId)!,
      dispatch,
      env: mobileSaveEnv(async () => {
        shareCalls += 1;
      }),
      preparedBytes: null,
      snapshot: async () => ({ key: projectId, bytes: new Uint8Array([1, 2, 3]) }),
    });

    expect(shareCalls).toBe(1);
    expect(result.outcome.kind).toBe('handed-off');
    if (result.outcome.kind === 'handed-off') {
      expect(result.outcome.via).toBe('share');
    }
    expect(result.localStashOk).toBe(true);
    expect(state.saveMeta[projectId]?.lastExportMs).toBeTypeOf('number');
    expect(actions.some((a) => a.type === 'record-export')).toBe(true);
    expect(state.toast).toBe(SAVE_HANDED_OFF_SHARE_TOAST);
    expect(state.toast).toBe('已交給分享選單，請確認已存到想放的位置');
  });

  it('手機分享選單按取消（AbortError）：不記另存、不跳提示、不改稿件狀態', async () => {
    let { state, projectId } = makeNewDraftState();
    const beforeProjects = state.projects;
    const beforeMeta = state.saveMeta[projectId];
    const actions: Action[] = [];
    const dispatch = (action: Action) => {
      actions.push(action);
      state = reduce(state, action);
    };
    let shareCalls = 0;

    const result = await runSaveProjectAs({
      state,
      project: state.projects.find((p) => p.id === projectId)!,
      dispatch,
      env: mobileSaveEnv(async () => {
        shareCalls += 1;
        throw new DOMException('使用者取消分享', 'AbortError');
      }),
      preparedBytes: null,
      snapshot: async (_s, _p, persist) => {
        if (persist) throw new Error('取消時不該存本機副本');
        return { key: projectId, bytes: new Uint8Array([1, 2, 3]) };
      },
    });

    expect(shareCalls).toBe(1);
    expect(result.outcome).toEqual({ kind: 'cancelled' });
    expect(state.toast).toBeNull();
    expect(actions.some((a) => a.type === 'toast' && a.message !== null)).toBe(false);
    expect(state.saveMeta[projectId]?.lastExportMs).toBe(beforeMeta?.lastExportMs);
    expect(state.saveMeta[projectId]?.lastExportMs).toBeUndefined();
    expect(state.projects).toEqual(beforeProjects);
    for (const type of ['record-export', 'promote-stored', 'note-title-in-file'] as const) {
      expect(actions.some((a) => a.type === type), `取消時不該有 ${type}`).toBe(false);
    }
  });
});
