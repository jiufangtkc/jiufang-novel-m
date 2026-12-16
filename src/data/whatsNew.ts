/**
 * WO-129（暫定，待九方審）：改版說明資料檔（新版排最前面）。
 * 長期規則：每次上正式站附改版說明；新增功能升中間碼（0.3.0 → 0.4.0），
 * 修錯誤或小修升最後一碼（0.3.0 → 0.3.1）。
 */

export interface ReleaseNote {
  /** 對應 package.json 的版號（X.Y.Z，不寫 v）。 */
  readonly version: string;
  /** 給使用者看的臺灣繁體白話條列（每版至少 1 條）。 */
  readonly items: readonly string[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  // WO-169（九方 2026-12-16 16:15 定稿）
  {
    version: '0.24.0',
    items: ['設定和首頁多了「安裝成 App」，可以把編輯器裝到桌面或主畫面，之後從圖示直接打開。'],
  },
  // D-02＋D-03（暫定，待九方審）
  {
    version: '0.23.2',
    items: ['新增卡片時游標一律先停在標題；橫放時左邊三顆按鈕的間距一樣了。'],
  },
  // WO-167 第二段（九方 2026-12-16 15:20 定稿）
  {
    version: '0.23.1',
    items: ['資料集最下方的「最近刪除的卡片」也接到「找回」，按「‹ 找回」可以回總頁。'],
  },
  // WO-167（第一段）
  {
    version: '0.23.0',
    items: [
      '救回東西集中到『找回』，分成『刪掉的東西』和『舊版本』兩頁。',
      '寫作頁的 ⋯ 多了『留一版』，可以隨時把現在的稿子留一份。',
    ],
  },
  // WO-166（暫定，待九方審）
  {
    version: '0.22.0',
    items: [
      '手機直拿寫作時，下面多了「上一章」「下一章」。',
      '資料集每個分類的卡片都能改分類。',
      '手機目錄裡，章的選單可以直接移到別卷。',
      '新增卡片後可以直接打字。',
    ],
  },
  // WO-162（定稿）
  { version: '0.21.0', items: ['整理目錄時可以一次勾好幾章或幾幕，一起移動或刪除'] },
  // WO-164（暫定，待九方審）
  { version: '0.20.4', items: ['修好按「現在更新」有時沒有反應的問題'] },
  // WO-161（九方 2026-12-09 核准）
  { version: '0.20.3', items: ['資料集的卡片可以複製一份來改'] },
  // WO-159（暫定，待九方審）
  { version: '0.20.2', items: ['有新版本時，會先幫你把稿子暫存好，再讓你自己決定什麼時候更新'] },
  // WO-158 第 3 段（暫定，待九方審）
  { version: '0.20.1', items: ['存檔沒成功時的提示更準確了'] },
  // WO-156（暫定，待九方審）
  {
    version: '0.20.0',
    items: [
      '手機直拿打字時，鍵盤上方那一排標點的最右邊多了「看卡片」，一按就開，鍵盤不會收。這時上面那顆「看卡片」會先收起來。',
      '兩種舊版改了名字：目錄裡長按章節的是「自動留的舊版」，寫作頁「⋯」裡的是「我自己留的版本」。',
      '目錄的「最近刪除」改叫「最近刪除的章幕」，資料集的改叫「最近刪除的卡片」。',
      '檔案頁的存檔按鈕下面多了一句說明，講清楚稿子會存到哪裡。',
      '首頁只留「開新稿子」「開啟稿子」兩顆大按鈕，匯入改成下面的小字「或從文字檔匯入」。',
      '手機專注模式的離開鈕移到右下角，大拇指比較好按。',
    ],
  },
  // WO-155（暫定，待九方審）
  {
    version: '0.19.0',
    items: [
      '匯出資料集現在可以改選「Excel」：會得到一個試算表，一個分類一張工作表，每張卡一列，方便給人檢閱。原來的 Word 和網頁匯出還在，用法不變。',
    ],
  },
  // WO-154（暫定，待九方審）
  {
    version: '0.18.0',
    items: [
      '匯出資料集現在可以改選「網頁（Wiki）」：會得到一個能離線打開的網頁，左邊是分類目錄，點卡片就能看完整內容，也有搜尋和時間線。原來的 Word 匯出還在，用法不變。',
    ],
  },
  // WO-153（暫定，待九方審）
  {
    version: '0.17.0',
    items: [
      '檔案頁新增「匯出資料集」：可把角色、世界觀等卡片匯出成一個 Word 檔，方便寫作品介紹或交給合作對象。預設匯出整份資料集，也可以只勾選某幾個分類。最近刪除的卡片不會進這個檔。',
    ],
  },
  // WO-152（暫定，待九方審）
  {
    version: '0.16.2',
    items: [
      '寫作頁的「上次存檔」、首頁的「上次編輯」，在你開啟一份稿子檔後，會改成顯示這份檔最後被存過的時間，不再只記住這個裝置自己上次存檔的時間。請用「開啟稿子」選那份檔才會更新；只從最近清單點進去，不會自己去對雲端。',
    ],
  },
  // WO-151（暫定，待九方審）
  {
    version: '0.16.1',
    items: [
      '在 iPhone、iPad 加到主畫面的 App 裡，頂部狀態列改成獨立一條，不再把書名、章名和右上按鈕蓋成黑黑的。修好上線後，請把主畫面上的圖示刪掉，再從 Safari 加一次，新設定才會生效。',
    ],
  },
  // WO-150（暫定，待九方審）
  {
    version: '0.16.0',
    items: [
      '全書的稿子版本現在有總量上限；接近上限會先提醒，真的要清掉最舊、沒寫備註的版本前會先問你。有備註的版本不會被自動清掉。',
      '新開的稿子在第一次存成檔案以前，改放在比較寬敞的暫存位置，比較不容易因為暫存空間不足而丟字。還沒另存時，仍會顯示「還沒存成檔案」。',
    ],
  },
  // WO-149（暫定，待九方審）
  {
    version: '0.15.0',
    items: [
      '電腦與平板的左側導覽多了「俯瞰模式」：整個畫面用卡片排出每一卷、每一章和它們的摘要，可以直接點章名進去寫，也能當場改摘要。',
      '每一章的卡片上會顯示這一章對應的時間軸事件點，可以在俯瞰模式裡把事件連到章、取消或移到別章；在時間軸改，這邊也會同步。',
    ],
  },
  // WO-148（暫定，待九方審）
  {
    version: '0.14.0',
    items: [
      '寫作區的目錄新增「大綱」：可依卷、章、幕俯瞰全書，每一章標題後面帶一兩行摘要。',
      '摘要可在大綱裡直接改；還沒寫時會先顯示該章開頭幾行。點章名就能進那一章接著寫。',
    ],
  },
  // WO-146（暫定，待九方審）
  {
    version: '0.13.0',
    items: [
      '寫作時打出資料集卡片的名稱開頭，旁邊會出現提示，點一下就補上完整名稱；不想要時按一次復原就回到原樣。',
      '游標停在完整的卡片名稱上時，可以點「看這張卡」，直接打開那張資料卡。',
    ],
  },
  // WO-147（暫定，待九方審）
  {
    version: '0.12.1',
    items: [
      '打開很長的章時，打字、選字和捲動比較不會卡住。現有功能都還在。',
      '停筆後的自動暫存改到背景進行，比較不會打斷你接著打字。',
    ],
  },
  // WO-145（暫定，待九方審）
  {
    version: '0.12.0',
    items: [
      '可以用日日寫的「傳送到九方編輯器M」，把文章一鍵放到「來自日日寫」這本專案，每篇成為一章；你改過書名之後，下次仍會傳到同一本。',
      '同一篇再傳一次時，沒改過的會略過，有改過的會另存新章，不會覆蓋你已經改過的字。',
    ],
  },
  // WO-144（暫定，待九方審）
  {
    version: '0.11.0',
    items: [
      '寫作頁頁首新增「記靈感」：按一下就能把靈感存成卡片，先放在資料集的「靈感」分類，之後再改到角色或世界觀等分類。',
      '資料集最上面會出現「靈感」分類，可把卡片改到其他分類。',
    ],
  },
  // WO-142（暫定，待九方審）
  {
    version: '0.10.0',
    items: [
      '寫作頁新增全形標點列：可插入全形空白、破折號、刪節號和引號等出版常用標點，方便在 iPhone 無法使用第三方輸入法時使用。',
    ],
  },
  // WO-143（暫定，待九方審）
  {
    version: '0.9.1',
    items: [
      '再開同一本稿子時，會先告訴你這個裝置上已經有了，讓你選要打開原本那份，還是用剛選的檔取代，不會再默默多出一份',
      '首頁不再把書名相同的稿子收成一筆，每一份都列出來並標示差別，刪除時也會講清楚刪的是哪一份',
    ],
  },
  // WO-141（暫定，待九方審）
  {
    version: '0.9.0',
    items: [
      '版本清單新增「比較」：可逐字對照任一份舊版與現在這一章的差異，並自動統計增減字數與改動段數',
      '連續未改動的段落會先收起來，只留前後各一段方便對照，點一下即可展開原文',
    ],
  },
  // WO-140（暫定，待九方審）
  {
    version: '0.8.0',
    items: [
      '新增稿子版本：可以把這一章目前的樣子存下來，之後查看或回到舊版；版本會跟著稿子檔一起保存',
      '回到舊版之前，會先自動把現在的樣子存一份，回去後也可以復原',
    ],
  },
  // WO-139（暫定，待九方審）
  {
    version: '0.7.0',
    items: [
      '排版新增『統一標點』：一鍵把破折號、刪節號、引號和中文裡的半形標點，統一成臺灣出版常用的寫法',
    ],
  },
  // WO-138（暫定，待九方審）
  {
    version: '0.6.0',
    items: [
      // 返工 1（WO-138 暫定，待九方審）
      '從刪稿暫存區放回去的字、以及收進暫存區的刪除，都不會算進今天的進度；只有新打的字才算',
      '新增刪稿暫存區：改稿時一次刪掉較長的段落會先留下來，可註記當時為什麼刪，也能放回原來的章節',
      '這些刪稿會跟著稿子檔一起保存；打錯字的小刪除不會進去，避免存檔無謂變大',
    ],
  },
  // WO-137（暫定，待九方審）
  {
    version: '0.5.0',
    items: [
      '替每份稿子建立固定識別紀錄，方便日後重複開檔或跨裝置時認出同一部稿子（打開舊稿不會主動改寫原檔，等你下次儲存時才寫入）',
      '統一稿子附加資料的相容規則：電腦版可照常開啟新存的稿子，遇到新版新增的附加資料也會原樣保留，不影響正文、目錄與卡片',
    ],
  },
  // WO-135（暫定，待九方審）
  {
    version: '0.4.4',
    items: [
      '刪掉章節後按復原，時間線上連到這章的事件會一起接回來',
    ],
  },
  // WO-133（暫定，待九方審）
  {
    version: '0.4.3',
    items: [
      '瀏覽器暫時記不住原檔位置時，正常的九方稿件仍可照常開啟',
      '開啟非九方稿件或較新版本的稿件檔時，會清楚說明原因，不再誤開空白稿',
      '從「最近刪除」或「復原」救回章節與卡片時，會先確認存妥再移除刪除紀錄',
      '修正另存檔案與畫面提示可能不一致的情況，並統一介面用字',
    ],
  },
  // WO-132（暫定，待九方審）
  {
    version: '0.4.2',
    items: [
      '寫作頁「還沒存成檔案」改成畫面一角的小標示，存檔狀態也改為只在一處顯示',
      '排版後一開始打字就會收起「排版好了」提示，按「復原」不會清掉新打的字',
      '誤刪章節後再復原，時間線事件會一起連回原本的章',
      '暫存或自動存檔沒成功時，畫面會清楚提醒',
      '修正在剛打完字立刻按存檔快速鍵、原檔已在別處更新，或瀏覽器暫存異常時可能漏字或覆蓋的問題',
    ],
  },
  // WO-131（暫定，待九方審）
  {
    version: '0.4.1',
    items: [
      '存檔提醒改成只在畫面角落顯示，不再跳出視窗',
    ],
  },
  // WO-130（暫定，待九方審）
  {
    version: '0.4.0',
    items: [
      '自動存檔：在電腦的 Chrome 或 Edge 存成檔案一次後，有改字就每 5 分鐘自動存回去',
      '還沒存成檔案時會提醒你',
    ],
  },
  {
    version: '0.3.0',
    items: [
      '事件時間線：照故事順序或章節順序排事件，電腦寬螢幕還能雙線對照',
      '設定頁新增贊助按鈕',
    ],
  },
];

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/** 嚴格解析 X.Y.Z 三段版號為非負安全整數；格式不符回傳 null。 */
export function parseVersion(raw: string): readonly [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const match = VERSION_PATTERN.exec(raw);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  return [major, minor, patch];
}

/** 依數值比較兩組版號；任一側無法解析時回傳 null。 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const parsedA = parseVersion(a);
  const parsedB = parseVersion(b);
  if (!parsedA || !parsedB) return null;
  for (let i = 0; i < 3; i += 1) {
    if (parsedA[i]! < parsedB[i]!) return -1;
    if (parsedA[i]! > parsedB[i]!) return 1;
  }
  return 0;
}

/** 判斷目前版本是否高於上次看過的版本；舊值損壞無法解析時，只要字串不同就視為需要重記一次。 */
export function isNewerVersion(current: string, seen: string): boolean {
  const cmp = compareVersions(current, seen);
  if (cmp !== null) return cmp > 0;
  return current !== seen;
}

function normalizeNote(note: ReleaseNote): ReleaseNote | null {
  const validItems = note.items.filter((item) => item.trim() !== '');
  if (validItems.length === 0) return null;
  return { version: note.version, items: validItems };
}

/** 查詢指定版號的改版條目；找不到或過濾空白後沒有有效條目時回傳 null。 */
export function findReleaseNote(
  version: string,
  notes: readonly ReleaseNote[] = RELEASE_NOTES,
): ReleaseNote | null {
  const found = notes.find((note) => note.version === version);
  if (!found) return null;
  return normalizeNote(found);
}

/** 取出早於目前版本的歷版有效條目，維持新版在前順序。 */
export function previousReleaseNotes(
  currentVersion: string,
  notes: readonly ReleaseNote[] = RELEASE_NOTES,
): readonly ReleaseNote[] {
  const out: ReleaseNote[] = [];
  for (const note of notes) {
    if (note.version === currentVersion) continue;
    const cmp = compareVersions(note.version, currentVersion);
    if (cmp !== null && cmp >= 0) continue;
    const normalized = normalizeNote(note);
    if (normalized) out.push(normalized);
  }
  return out;
}
