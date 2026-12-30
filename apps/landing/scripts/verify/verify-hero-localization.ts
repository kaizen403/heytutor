import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEFAULT_HERO_LESSON_LOCALE,
  heroLessonAssets,
  heroLessonLocaleLabel,
} from '../../src/components/hero-lesson/heroLessonLocale.ts'
import narrations from '../../src/components/hero-lesson/lessonNarration.json' with { type: 'json' }
import lesson from '../../src/components/hero-lesson/lessonAsset.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

assert.equal(DEFAULT_HERO_LESSON_LOCALE, 'en-US')

assert.equal(heroLessonLocaleLabel('en-US'), 'US English')
assert.deepEqual(heroLessonAssets('en-US'), {
  audio: '/hero/lesson-en-us.mp3',
  timings: '/hero/lesson-timings-en-us.json',
})

for (const locale of ['en-US'] as const) {
  assert.equal(narrations[locale].length, lesson.segments.length, `${locale} covers every lesson segment`)
  assert.ok(narrations[locale].every((line) => line.trim().length > 0), `${locale} has no silent segment`)
}
assert.ok(narrations['en-US'].every((line) => !/\p{Script=Devanagari}|centimetre|\bcentre\b/u.test(line)), 'US copy is English with US spelling')

const window = read('src/components/lesson-showcase/LiveLessonWindow.tsx')
assert.match(window, /const locale = DEFAULT_HERO_LESSON_LOCALE/, 'the demo voice does not depend on country')
assert.match(window, /DashboardMockup/, 'the demo uses the live whiteboard renderer')
assert.doesNotMatch(window, /<video|lesson-loop\.mp4/, 'the low-cadence screen recording is gone')
assert.match(window, />\s*Listen\s*</, 'the voice button says Listen')
assert.match(window, /compact=/, 'mobile gets a responsive product layout')
assert.match(window, /whitespace-nowrap/, 'the locale CTA stays a compact one-line control on phones')

const showcase = read('src/components/LessonShowcase.tsx')
assert.doesNotMatch(showcase, /rotateX\(|scale\(/, 'the desktop lesson window never zooms or tilts')

const css = read('src/components/hero-lesson/heroProduct.css')
assert.match(css, /data-compact/, 'the live product has an explicit compact layout')
assert.match(css, /display:\s*none/, 'compact mode removes the sidebar rather than cropping pixels')

console.log('verify-hero-localization: every visitor gets US English; live board stays fully framed')
