import { useState } from 'react';
import { useLayout } from '../layout';
import { addDays, writingDayKey } from '../domain/dailyGoal';
import { clockTime, periodStart, writingTrend, type Period } from '../domain/writingHistory';
import { useNavigate, useParams } from 'react-router-dom';
import { ManuscriptNotFound } from '../components/ManuscriptNotFound';
import { BackIcon } from '../components/Icons';
import { LOG_IMPORTED_DAY_NOTE, VISUAL_WRITING_RECORD } from '../copy/userFacing';
import { formatCalendarDate } from '../domain/formatCalendarDate';
import { formatDuration, type WritingLogRow } from '../domain/writingLog';
import type { ProjectImportEvents } from '../state/importEvents';
import { displayLogRows, projectImportEventsOf, projectExportEventsOf, useProject, useSample } from '../state/sampleStore';
import './importExport.css';
import './writingHistory.css';

export function LogCardItem({
  row,
  imported = false,
}: {
  row: WritingLogRow;
  /** WO-120：這份稿子這一個寫作日有匯入事件（同日多筆也只算有）。 */
  imported?: boolean;
}) {
  return (
    <li className="log-card" data-testid={`log-card-${row.date}`}>
      <strong>{formatCalendarDate(row.date)}</strong>
      <span>字數 {row.word_count}</span>
      <span>寫作時間 {formatDuration(row.duration)}</span>
      {/* WO-120：只在匯入日顯示一行；不顯示次數。匯出事件仍記在檔內；大量刪除資料保留但不顯示。 */}
      {imported ? <span data-testid="log-import-row">{LOG_IMPORTED_DAY_NOTE}</span> : null}
    </li>
  );
}

type Range = { start: string; end: string };

function eventTimes(events: ProjectImportEvents) {
  const times = new Map<string, string[]>();
  for (const { dayKey, atMs } of Object.values(events).sort((a, b) => a.atMs - b.atMs)) {
    const entries = times.get(dayKey) ?? [];
    entries.push(clockTime(atMs));
    times.set(dayKey, entries);
  }
  return times;
}

function writingTime(seconds: number) {
  return seconds > 0 && seconds < 60 ? Math.round(seconds) + ' 秒' : formatDuration(seconds);
}

function DayDetails({ row, imports, exports }: {
  row: WritingLogRow;
  imports: string[];
  exports: string[];
}) {
  const { details } = row;
  return (
    <section className="writing-details">
      <h2>{formatCalendarDate(row.date)}</h2>
      <p>這天合計 {row.word_count} 字・{writingTime(row.duration)}</p>
      {!details && (row.duration > 0 || row.word_count > 0 || (!imports.length && !exports.length)) && (
        <p className="hint">舊紀錄僅有每日總計，沒有章節與寫作時段明細。</p>
      )}
      {details && <>
        {details.partial && <p className="hint">這天的舊紀錄僅有每日總計，以下列出開始記明細後的內容。</p>}
        <h3>寫了哪幾章</h3>
        {details.chapters.map(({ id, title, words }) => (
          <div className="writing-line" key={id}>
            <span>{title || '未命名章節'}</span><b>{words > 0 ? '+' : ''}{words} 字</b>
          </div>
        ))}
        <h3>分 {details.sessions.length} 次寫</h3>
        {details.sessions.map(({ start, end }, index) => (
          <p key={index}>{clockTime(start)} ～ {clockTime(end)}</p>
        ))}
        <p className="hint">停筆超過 30 分鐘算新的一次。時段包含短暫休息，每日總計沿用原本的計時方式。</p>
      </>}
      <h3>匯入與匯出全文</h3>
      <p>匯入 {imports.length} 次　{imports.join('、')}</p>
      <p>匯出 {exports.length} 次　{exports.join('、')}</p>
    </section>
  );
}

export function DailyLogs({ range }: { range?: Range }) {
  const { projectId = '' } = useParams();
  const { state } = useSample();
  const { isWide } = useLayout();
  const [selected, select] = useState('');
  const imports = eventTimes(projectImportEventsOf(state, projectId));
  const exports = eventTimes(projectExportEventsOf(state, projectId));
  const today = writingDayKey(new Date(), state.schedule.dayEndHour);
  const rows = displayLogRows(state, projectId).filter((row) =>
    (!range || (row.date >= range.start && row.date <= range.end)) &&
    (row.details || row.word_count || row.duration || imports.has(row.date) || exports.has(row.date)
      || row.date < today),
  );
  const active = rows.find((row) => row.date === selected) ?? (isWide ? rows[0] : undefined);
  if (!rows.length) return <p className="hint">這段期間沒有紀錄。</p>;
  return (
    <div className={isWide ? 'writing-days wide-days' : 'writing-days'}>
      <ul className="log-list">
        {rows.map((row) => {
          const incoming = imports.get(row.date) ?? [];
          const outgoing = exports.get(row.date) ?? [];
          const open = row === active;
          return (
            <li className="log-card" data-testid={`log-card-${row.date}`} key={row.date}>
              <button type="button" aria-expanded={open} onClick={() => select(open && !isWide ? '' : row.date)}>
                <strong>{formatCalendarDate(row.date)} {open ? '▴' : '▾'}</strong>
                <span>{row.word_count} 字</span><span>{writingTime(row.duration)}</span>
                <span>匯入 {incoming.length} 次</span><span>匯出 {outgoing.length} 次</span>
              </button>
              {open && !isWide && <DayDetails row={row} imports={incoming} exports={outgoing} />}
            </li>
          );
        })}
      </ul>
      {isWide && active && <DayDetails row={active}
        imports={imports.get(active.date) ?? []} exports={exports.get(active.date) ?? []} />}
    </div>
  );
}

function shortDate(day: string) {
  return day.slice(5).replace('-', '/').replace(/\b0/g, '');
}

function Trends({ buckets, period, onPick }: {
  buckets: ReturnType<typeof writingTrend>;
  period: Period;
  onPick: (range: Range) => void;
}) {
  const [metric, setMetric] = useState<'words' | 'seconds'>('words');
  const total = buckets.reduce((sum, item) => sum + item[metric], 0);
  const peak = Math.max(1, ...buckets.map((item) => item[metric]));
  const divisor = metric === 'words' || peak < 60 ? 1 : 60;
  const unit = metric === 'words' ? '字' : divisor === 1 ? '秒' : '分鐘';
  return <>
    <section className="panel writing-chart">
      <div className="writing-line">
        <h2>每{period}走勢</h2>
        <div className="writing-switch">
          <button aria-pressed={metric === 'words'} onClick={() => setMetric('words')}>字數</button>
          <button aria-pressed={metric === 'seconds'} onClick={() => setMetric('seconds')}>寫作時間</button>
        </div>
      </div>
      <div className="writing-bars" role="group" aria-label={`每${period}${metric === 'words' ? '字數' : '寫作時間'}（${unit}）`}>
        {buckets.map((item) => (
          <button key={item.start} onClick={() => onPick(item)}
            aria-label={`查看 ${item.start} 至 ${item.end}，${item.words} 字，${writingTime(item.seconds)}`}>
            <small>{metric === 'words' ? item.words : Math.round(item.seconds / divisor)}</small>
            <span style={{ height: 112 * item[metric] / peak }} />
            <small>{period === '週' ? shortDate(item.start) : Number(item.start.slice(5, 7)) + '月'}</small>
          </button>
        ))}
      </div>
      <p className="hint">
        {metric === 'seconds' && <>單位為{unit}・</>}合計 {metric === 'words' ? total + ' 字' : writingTime(total)}・
        平均每{period} {Math.round(total / buckets.length / divisor)} {unit}
      </p>
    </section>
    {!buckets.some((item) => item.days) && <p className="hint">這段期間沒有寫作紀錄。</p>}
    <div className="log-list">
      {buckets.slice().reverse().map((item) => (
        <button className="writing-total panel" key={item.start} onClick={() => onPick(item)}>
          <strong>{period === '週' ? shortDate(item.start) + '～' + shortDate(item.end) : item.start.slice(0, 7)}</strong>
          <span>{item.words} 字</span><span>{writingTime(item.seconds)}</span><span>{item.days} 天</span>
        </button>
      ))}
    </div>
  </>;
}

export function LogsScreen() {
  const { projectId = '' } = useParams();
  const project = useProject(projectId);
  const { state } = useSample();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Period | '日'>('週');
  // 走勢頁一次切換整組，從柱子進入日清單後一次切換一週或一個月。
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Period>();
  if (!project) return <ManuscriptNotFound />;
  const today = writingDayKey(new Date(), state.schedule.dayEndHour);
  const buckets = tab === '日' ? [] : writingTrend(state.logs, today, tab, page);
  const dailyPeriod = picked ?? '月';
  const range = tab === '日' ? {
    start: periodStart(today, dailyPeriod, -page),
    end: addDays(periodStart(today, dailyPeriod, 1 - page), -1),
  } : { start: buckets[0]!.start, end: buckets.at(-1)!.end };

  function switchTab(next: typeof tab) {
    setTab(next);
    setPage(0);
    setPicked(undefined);
  }

  return (
    <div className="page" data-testid="logs-screen">
      <header className="topbar">
        <button type="button" className="icon-button" aria-label="返回" onClick={() => navigate(-1)}>
          <BackIcon />
        </button>
        <h1>寫作過程紀錄</h1>
      </header>
      <div key={tab} className="scroll-pane logs-page">
        <div className="writing-history">
          <p className="hint">{VISUAL_WRITING_RECORD}</p>
          <div className="writing-switch" role="group" aria-label="查看期間">
            {(['週', '月', '日'] as const).map((name) => (
              <button key={name} aria-pressed={name === tab} onClick={() => switchTab(name)}>{name}</button>
            ))}
          </div>
          <div className="writing-line writing-range">
            <button aria-label="上一段期間" onClick={() => setPage(page + 1)}>‹</button>
            <strong>{range.start.replaceAll('-', '/')} ～ {range.end.replaceAll('-', '/')}</strong>
            <button aria-label="下一段期間" disabled={!page} onClick={() => setPage(page - 1)}>›</button>
          </div>
          {tab === '日' ? <>
            {picked && <button className="writing-back" onClick={() => {
              setTab(picked);
              setPage(Math.floor(page / (picked === '週' ? 8 : 6)));
              setPicked(undefined);
            }}>返回每{picked}走勢</button>}
            <DailyLogs key={range.start} range={range} />
            <p className="hint">從文字檔匯入的字不算在這裡。</p>
          </> : <Trends buckets={buckets} period={tab} onPick={(item) => {
            const index = buckets.findIndex((bucket) => bucket.start === item.start);
            setTab('日');
            setPicked(tab);
            setPage((page + 1) * buckets.length - index - 1);
          }} />}
        </div>
      </div>
    </div>
  );
}
