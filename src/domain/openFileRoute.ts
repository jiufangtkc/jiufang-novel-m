/**
 * 開檔該走「系統選檔 picker」還是「隱藏的 file input」。
 *
 * WO-123 曾讓 Windows 桌面一律走 file input（怕系統選檔視窗蓋住瀏覽器時，瀏覽器自行取消 picker）。
 * 但 file input 拿不到檔案把手，Windows 第一次開稿就記不住原檔位置，無法開稿比對原檔。
 * WO-177 起：只要瀏覽器支援 picker 就走 picker（含 Windows Edge／Chrome）；不支援（手機等）才走 file input。
 * canPickLocalFiles() 不動，存檔能力與手機分流不受影響。
 */

export type OpenRoute = 'picker' | 'input';

/** 支援 picker 就走 picker，其他走既有 input。 */
export function decideOpenRoute(input: { canPick: boolean }): OpenRoute {
  return input.canPick ? 'picker' : 'input';
}

/**
 * 開檔分派：hook 的 open 直接呼叫這裡（同步，維持在點擊的有效操作時機內）。
 * runPicker／clickInput 由呼叫端提供；一次呼叫只會執行其中一個、且只一次。
 */
export function dispatchOpen(input: {
  canPick: boolean;
  runPicker: () => void;
  clickInput: () => void;
}): OpenRoute {
  const route = decideOpenRoute({ canPick: input.canPick });
  if (route === 'picker') input.runPicker();
  else input.clickInput();
  return route;
}
