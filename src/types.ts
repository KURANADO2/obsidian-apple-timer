export type Phase = 'idle' | 'focus' | 'shortBreak' | 'longBreak'

export interface Anchor {
  kind: 'task' | 'note'
  path: string          // vault 相对路径，含 .md，如 'Projects/ProjectX.md'
  blockId?: string      // 仅 kind==='task'，不含 ^ 前缀，如 'apple-a1b2c3'
  display: string       // 任务文本或笔记名，面板展示用
}

export interface TimerSnapshot {
  phase: Phase
  running: boolean           // true=倒计时中；false 且 phase!=='idle' 表示暂停或休息待开始
  endsAtMs: number | null    // running 时的绝对结束时刻
  remainingMs: number | null // 非 running 时的剩余毫秒（休息待开始 = 完整休息时长）
  startedAtMs: number | null // 当前 focus 的开始时刻
  cycleIndex: number         // 当前周期内已完成 focus 数，0..longBreakInterval-1，长休完成后归 0
  cycleFallen: number        // 当前周期内已放弃 focus 数，abandon 成功 +1，长休完成/跳过时随 cycleIndex 归 0
  title: string
  anchor: Anchor | null
  interruptions: number
  /** 中断速记清单（quick-note 一期）；空清单时缺省，legacy 快照形状不变 */
  interruptionNotes?: InterruptionNote[]
  /** 本 phase 的计划总长（focus/break；含一次性编辑覆盖）。idle 或 legacy 快照可缺省 */
  sessionTotalMs?: number
  /** idle 下对下一次 focus 的一次性时长覆盖；开始即消耗。无覆盖时缺省 */
  pendingFocusMs?: number
}

export interface TimerConfig {
  focusMinutes: number
  shortBreakMinutes: number
  longBreakMinutes: number
  longBreakInterval: number
  autoStartBreak: boolean
  autoStartFocus: boolean
  author: string
}

export type SessionKind = 'focus' | 'break'

/** 一条中断速记：点击「Interrupted +1」的时刻 + 可选文字与分类 */
export interface InterruptionNote {
  text: string                       // 可空串（只选分类不写字）
  type: 'internal' | 'external' | null  // null = 未分类
  atMs: number                       // 点击时刻（不是提交时刻）
}

export interface SessionRecord {
  kind: SessionKind         // focus = 🍎 row, break = 🍏 row
  title: string              // 可空串
  startMs: number
  endMs: number
  durationMinutes: number    // 整数分钟
  status: 'done' | 'abandoned'
  interruptions: number
  /** 中断速记清单；空/无速记时缺省（记录行下无子行） */
  interruptionNotes?: InterruptionNote[]
  /** 收尾进度注记（wrap-up note）；无注记时缺省 */
  note?: string
  taskPath: string | null    // 任意锚点的 path；无锚点为 null
  taskBlockId: string | null // 仅任务级锚点；笔记级为 null
  author: string             // 可空串（空则不写字段）
}

export type TimerEventType =
  | 'focus-started' | 'focus-completed' | 'focus-abandoned'
  | 'break-started' | 'break-completed' | 'break-skipped'
  | 'paused' | 'resumed' | 'interruption' | 'interruption-noted' | 'tick'
  | 'duration-edited'

export interface TimerEvent {
  type: TimerEventType
  snapshot: TimerSnapshot
  record?: SessionRecord     // 仅 focus-completed / focus-abandoned / break-completed 携带
}

export type RestartResolution =
  | { action: 'none' }                                       // 无快照或 idle
  | { action: 'restored' }                                   // 暂停态原样恢复，或未过期 running 继续走
  | { action: 'prompt-expired-focus'; record: SessionRecord } // focus 已完整到期，待用户裁定
  | { action: 'silent-idle' }                                // 休息已过期，静默回 idle
