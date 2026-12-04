import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES } from '../data/whatsNew';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import * as copy from './overviewCopy';

describe('WO-149 俯瞰模式用字（暫定，鎖死）', () => {
  it('入口、標題、頁首', () => {
    expect(copy.OVERVIEW_NAV_LABEL).toBe('俯瞰模式');
    expect(copy.OVERVIEW_TITLE).toBe('俯瞰模式');
    expect(copy.OVERVIEW_BACK).toBe('回寫作');
    expect(copy.OVERVIEW_VIEW_FULL).toBe('章＋幕');
    expect(copy.OVERVIEW_VIEW_CHAPTERS).toBe('只看章');
    expect(copy.OVERVIEW_LAST_PLACE).toBe('上次寫到這裡');
  });

  it('事件點區塊與卷標題列', () => {
    expect(copy.overviewEventCount(3)).toBe('事件點 3');
    expect(copy.OVERVIEW_CONNECT_EVENT).toBe('連事件點');
    expect(copy.overviewMoreEvents(2)).toBe('還有 2 個');
    expect(copy.OVERVIEW_EVENT_EMPTY_TIME).toBe('尚未填寫');
    expect(copy.OVERVIEW_WRITE_VOLUME_SUMMARY).toBe('寫卷的摘要');
    expect(copy.overviewVolumeStats(2, 12345, 4)).toBe('2 章・12,345 字・事件點 4');
    expect(copy.overviewStoryPosition(5)).toBe('第 5 件');
  });

  it('面板用字', () => {
    expect(copy.overviewPanelTitle('第三章 十年前的火')).toBe('第三章　十年前的火的事件點');
    expect(copy.overviewPanelTitle('序')).toBe('序的事件點');
    expect(copy.OVERVIEW_PANEL_HINT).toBe('一個事件點只會出現在一章。選到已連在別章的，會從原本那章移過來（可以復原）。');
    expect(copy.OVERVIEW_PANEL_LINKED).toBe('已連到這章');
    expect(copy.OVERVIEW_PANEL_UNLINKED).toBe('還沒連到任何章');
    expect(copy.OVERVIEW_PANEL_OTHER).toBe('連在其他章的事件點');
    expect(copy.OVERVIEW_PANEL_UNLINK).toBe('取消連結');
    expect(copy.OVERVIEW_PANEL_LINK).toBe('連到這章');
    expect(copy.OVERVIEW_PANEL_MOVE).toBe('移到這章');
    expect(copy.OVERVIEW_PANEL_ADD_IN_TIMELINE).toBe('到時間軸新增事件');
    expect(copy.OVERVIEW_PANEL_DONE).toBe('完成');
    expect(copy.OVERVIEW_UNDO).toBe('復原');
  });

  it('空白狀態', () => {
    expect(copy.OVERVIEW_NO_EVENTS).toBe('這本書的時間軸還沒有事件。事件點建好後，會顯示在每一章的卡片上。');
    expect(copy.OVERVIEW_GO_TIMELINE).toBe('去時間軸');
    expect(copy.OVERVIEW_NO_CHAPTERS_TITLE).toBe('這份稿子還沒有章');
    expect(copy.OVERVIEW_NO_CHAPTERS_BODY).toBe('到寫作頁的目錄新增一章，就能在這裡俯瞰全書。');
    expect(copy.OVERVIEW_GO_WRITE).toBe('去寫作');
  });

  it('讀螢幕報讀', () => {
    expect(copy.overviewOpenAria('第三章')).toBe('打開「第三章」接著寫');
    expect(copy.overviewEditSummaryAria('第三章')).toBe('編輯「第三章」的摘要');
    expect(copy.overviewEventsAria('第三章')).toBe('「第三章」的事件點');
    // 追加 1（暫定用字）
    expect(copy.overviewEventOpenAria('第 1 件【範例】事件 1')).toBe('在時間軸開啟事件點「第 1 件【範例】事件 1」');
    expect(copy.OVERVIEW_REGION_ARIA).toBe('俯瞰模式');
  });

  it('復原提示列用字', () => {
    expect(copy.overviewLinkNotice('link', '火災', '第三章')).toBe('已把「火災」連到第三章');
    expect(copy.overviewLinkNotice('move', '火災', '第三章')).toBe('已把「火災」移到第三章');
    expect(copy.overviewLinkNotice('unlink', '火災', '第三章')).toBe('已取消「火災」的連結');
  });

  it('返工 1：連結失敗提示（事件點／章已不在），不混用「復原」字樣', () => {
    expect(copy.OVERVIEW_LINK_EVENT_MISSING).toBe('這個事件點已經不在了，沒有連結。');
    expect(copy.OVERVIEW_LINK_EVENT_MISSING).not.toContain('復原');
    expect(copy.OVERVIEW_LINK_REJECTED).toBe('這一章已經不在了，沒有連結。');
  });

  it('全部是臺灣繁體：不含常見簡體字與中國用語', () => {
    const text = readFileSync(new URL('./overviewCopy.ts', import.meta.url), 'utf8');
    const simplified = '这个们还时开关说么为见后从两乐书页应当发会来对样';
    for (const char of simplified) expect(text.includes(char)).toBe(false);
    for (const word of ['软件', '默认', '视频', '信息', '文件夹']) expect(text.includes(word)).toBe(false);
  });
});

describe('WO-149 版號與改版說明', () => {
  it('版號已升 0.16.2（WO-152）、schema 仍 14、0.15.0 的改版說明在第四筆逐字不動', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.16.2');
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    expect(RELEASE_NOTES[3]?.version).toBe('0.15.0');
    expect(RELEASE_NOTES[3]?.items).toHaveLength(2);
    expect(RELEASE_NOTES[4]?.version).toBe('0.14.0');
  });
});
