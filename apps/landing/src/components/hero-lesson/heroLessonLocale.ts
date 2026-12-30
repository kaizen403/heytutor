export type HeroLessonLocale = 'en-US'

/** Every visitor hears the tutor's default voice, US English, in every country. */
export const DEFAULT_HERO_LESSON_LOCALE: HeroLessonLocale = 'en-US'

const LOCALE_LABELS: Record<HeroLessonLocale, string> = {
  'en-US': 'US English',
}

export function heroLessonLocaleLabel(locale: HeroLessonLocale): string {
  return LOCALE_LABELS[locale]
}

export function heroLessonAssets(locale: HeroLessonLocale): { audio: string; timings: string } {
  const slug = locale.toLowerCase()
  return {
    audio: `/hero/lesson-${slug}.mp3`,
    timings: `/hero/lesson-timings-${slug}.json`,
  }
}
