import type { CSSProperties } from 'react';

/** 復原條的細線從「已經過的時間」接著縮，畫到別處（例如回找回總頁）也不會從頭算。token 就是丟掉當下的時間。 */
export function undoMeterStyle(token: number): CSSProperties {
  return { animationDelay: `-${Math.max(0, Date.now() - token)}ms` };
}
