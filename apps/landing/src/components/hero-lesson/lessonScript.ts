/** Captured square-pyramid lesson and its recorded media clock.
 * Geometry comes from the verified scene; speech uses the current tutor provider.
 * The offline recorder executes the current whiteboard and ink conductor.
 */
import asset from './lessonAsset.json' with { type: 'json' }
import narration from './lessonNarration.json' with { type: 'json' }
import type { TutorSegment, VerifiedDiagram } from '@heytutor/drawing'
import type { AudioTimings } from '@heytutor/tutor-core'
import { DEFAULT_HERO_LESSON_LOCALE, type HeroLessonLocale } from './heroLessonLocale.ts'

export const QUESTION_TEXT = asset.question
export const LESSON_TITLE = asset.title
export const VERIFIED_DIAGRAM = asset.diagram as unknown as VerifiedDiagram
type HeroSegment = TutorSegment & {
  verifiedDiagramIntro: boolean
  timings?: AudioTimings
}
const BASE_SEGMENTS = asset.segments as unknown as HeroSegment[]

function localizeSegments(locale: HeroLessonLocale): HeroSegment[] {
  return BASE_SEGMENTS.map((segment, index) => ({
    ...segment,
    narration: narration[locale][index] ?? segment.narration,
    timings: undefined,
  }))
}

const HERO_SEGMENTS_BY_LOCALE: Record<HeroLessonLocale, HeroSegment[]> = {
  'en-US': localizeSegments('en-US'),
}

export function heroSegments(locale: HeroLessonLocale): HeroSegment[] {
  return HERO_SEGMENTS_BY_LOCALE[locale]
}

export const HERO_SEGMENTS = heroSegments(DEFAULT_HERO_LESSON_LOCALE)

function summarizeSegments(locale: HeroLessonLocale) {
  return heroSegments(locale).map((segment) => ({
    speech: segment.narration,
    bubble: '',
    fallbackDuration:
      segment.timings?.totalDuration ?? Math.max(2, segment.narration.length * 0.065),
  }))
}

const LESSON_SEGMENTS_BY_LOCALE = {
  'en-US': summarizeSegments('en-US'),
} satisfies Record<HeroLessonLocale, ReturnType<typeof summarizeSegments>>

export function lessonSegments(locale: HeroLessonLocale) {
  return LESSON_SEGMENTS_BY_LOCALE[locale]
}

export const SEGMENTS = lessonSegments(DEFAULT_HERO_LESSON_LOCALE)

/* ── Timing model ─────────────────────────────────────────────────────────── */

export interface LessonTiming {
  /** Absolute start of each segment, seconds from lesson audio start. */
  starts: number[]
  /** Total spoken duration, seconds. */
  total: number
  /** Per-sentence provider alignment. */
  segments?: AudioTimings[]
}

export function fallbackTiming(locale: HeroLessonLocale = DEFAULT_HERO_LESSON_LOCALE): LessonTiming {
  const starts: number[] = []
  let t = 0
  for (const seg of lessonSegments(locale)) {
    starts.push(t)
    t += seg.fallbackDuration
  }
  return { starts, total: t }
}

export const HOLD_DURATION = 6.0
export const CLEAR_DURATION = 1.2

/**
 * The hero lesson plays at the tutor's natural pace. Keep this at 1 — HTML
 * `playbackRate` above 1 shifts pitch (chipmunk) even when the ink stays in
 * sync. Compress the loop by regenerating TTS at a higher `speed` dial, never
 * by stretching the MP3.
 */
export const PLAYBACK_SPEED = 1

/** Convert raw TTS seconds into wall-clock seconds at playback speed. */
export function toPlaybackTiming(raw: LessonTiming): LessonTiming {
  return {
    starts: raw.starts.map((s) => s / PLAYBACK_SPEED),
    total: raw.total / PLAYBACK_SPEED,
    segments: raw.segments,
  }
}

/** The loop opens on the first written row ("Given"): no typing, no thinking. */
export function loopDuration(timing: LessonTiming): number {
  return timing.total + HOLD_DURATION + CLEAR_DURATION
}

/* ── Pure state derivation: chrome state is a function of time ───────────── */

export type SimPhase = 'teaching' | 'hold' | 'clearing'

export interface LessonSnapshot {
  timeSeconds?: number
  phase: SimPhase
  /** Narration bubble text ('' hides the bubble). */
  bubble: string
  chip: 'thinking' | 'teaching'
  /** Pause/cancel teaching controls visible in the input bar. */
  teaching: boolean
}

export function deriveSnapshot(
  timeSeconds: number,
  timing: LessonTiming,
  locale: HeroLessonLocale = DEFAULT_HERO_LESSON_LOCALE,
): LessonSnapshot {
  const loop = loopDuration(timing)
  const lt = ((timeSeconds % loop) + loop) % loop
  const segments = lessonSegments(locale)

  if (lt < timing.total) {
    let seg = 0
    for (let i = 0; i < segments.length; i++) if (timing.starts[i] <= lt) seg = i
    return {
      phase: 'teaching',
      bubble: segments[seg].bubble,
      chip: 'teaching',
      teaching: true,
    }
  }

  if (lt < timing.total + HOLD_DURATION) {
    return {
      phase: 'hold',
      bubble: segments[segments.length - 1].bubble,
      chip: 'teaching',
      teaching: true,
    }
  }

  return { phase: 'clearing', bubble: '', chip: 'thinking', teaching: false }
}

/** Static snapshot for prefers-reduced-motion: the finished lesson. */
export function completedSnapshot(): LessonSnapshot {
  const timing = toPlaybackTiming(fallbackTiming())
  return deriveSnapshot(timing.total + 0.5, timing)
}
