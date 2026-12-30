# Speech providers

Cartesia is the default for narration and microphone transcription, and Sarvam speaks Hinglish and nine regional Indian languages (see below). ElevenLabs remains available independently for each capability. All credentials and provider selection stay on the server.

## Configuration

In `apps/tutor/.env.local` (or the EC2 process's `.env.production`):

```dotenv
TTS_PROVIDER=cartesia
STT_PROVIDER=cartesia
CARTESIA_API_KEY=<set privately>
# Optional: choose a teaching voice after auditioning it.
# CARTESIA_VOICE_ID=<voice UUID>
```

The default model is `sonic-3.6` (Cartesia's current flagship: top of the public TTS quality leaderboards, 44 languages). New students start on US English (`DEFAULT_ACCENT` in `packages/tutor-core/src/tts/voiceLanguage.ts`, matched by the `user_settings.accent` column default); a saved accent is never changed. The landing demo uses the same US voice in every country. Each English accent has a built-in teaching voice, so picking an accent on the lesson bar needs no voice-ID configuration: **Krishna** (`c63361f8-d142-4c62-8da7-8f8149d973d6`, easygoing conversational Indian English) for Indian English, **Courtney** (`16a4052e-1f11-47ac-95f5-9330bee062f9`, warm measured delivery for complex information) for UK English, and **Clara** (`01eaafa9-308a-4276-a017-6ab0cf061b1f`, precise enunciation for instructions) for US English. The live voice API confirms native `indian-english` / `en-IN`, `british` / `en-GB`, and `general-american` / `en-US` respectively, and each synthesizes on `sonic-3.6`. The previous Indian English voice, Simi, is deprecated in the live catalog. The API version is pinned to `2026-08-14`. `CARTESIA_MODEL` overrides the model; `CARTESIA_LOW_LATENCY_MODEL` optionally selects an alternative when Settings requests faster responses. The default uses the same model for both settings. Sonic 3.6 receives the selected locale; older model overrides receive a base language instead. Accent quality depends on the voice's supported accents. Language and playback speed sit on the lesson bar; the lesson settings sheet no longer holds those two controls.

Optional `CARTESIA_VOICE_ID_EN_GB`, `CARTESIA_VOICE_ID_EN_US`, and `CARTESIA_VOICE_ID_HI` override the built-in voices per accent. `CARTESIA_VOICE_ID` sets the Indian voice (and the Hindi fallback); it never masks the UK/US defaults, so every accent pill keeps its own accent. Dictation uses `ink-whisper` and the same key unless `CARTESIA_STT_API_KEY` is set. Its model can be overridden with `CARTESIA_STT_MODEL`. A voice switch mid-sentence lets the current line finish, then reconnects: the next segment always speaks in the newly selected voice, and audio generated in the old voice is dropped, never played.

To use ElevenLabs again, set `TTS_PROVIDER=elevenlabs` with the existing `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID`. Set `STT_PROVIDER=elevenlabs` with `ELEVENLABS_STT_API_KEY` for dictation. Its model, accent voices, and expressive voice settings are retained. Providers are never selected based on which key happens to be present; missing Cartesia configuration does not spend against ElevenLabs.

Restart the server after changing configuration. No database migration is required. A deployment without a usable selected provider can use the existing browser speech fallback; the speech-start guard surfaces failures when that fallback cannot start either.

## Indian language voices (Sarvam)

Hinglish (`audioLanguage: "hinglish"`, voice key `hi-IN`) is spoken by Sarvam `bulbul:v3` with speaker `ritu` when `SARVAM_API_KEY` is set. `SARVAM_SPEAKER` and `SARVAM_MODEL` override them (`providerConfig.ts`). Bengali (`bn-IN`), Gujarati (`gu-IN`), Kannada (`kn-IN`), Malayalam (`ml-IN`), Marathi (`mr-IN`), Odia (`od-IN`), Punjabi (`pa-IN`), Tamil (`ta-IN`) and Telugu (`te-IN`) use the same server-owned Sarvam voice and model, with their own locale on both HTTP and WebSocket requests. All ten Indian language choices ignore the English accent selection. A language change during a lesson waits for the next question; an English accent change still applies to the next segment.

A Sarvam key is required to offer Indian language voices in Settings: without it the server hides the choice, ignores attempts to save it, and reads a saved Indian language choice as English (`hinglishVoiceAvailable` checks only `SARVAM_API_KEY`). `CARTESIA_VOICE_ID_HI` sets the lower level Cartesia voice for `hi-IN` but does not enable the option for students. A legacy `"hindi"` setting is no longer recognised and reads as English.

- **Mixed script.** Regional narration uses the chosen language’s native script, with English subject terms and mathematics (`packages/tutor-core/src/llm/indianNarration.ts`). Runtime openings, given values, figure introductions, code examples and doubt acknowledgements use the same language. Saved figure introductions are rebuilt using the recorded language. Hinglish narration is Hindi in Devanagari and English in Latin script (`packages/tutor-core/src/llm/hinglishNarration.ts`); the subtitle shows exactly what is spoken. The board stays in English: a `WRITE` row in any of the supported Indian scripts is dropped and its narration still plays (`isIndianScriptWrite` in `commandPlacement.ts`).
- **Digits as English words.** Sarvam reads "9" as a Hindi numeral, but the pen finds a board row by its English number words. The prompt asks for words, and `sarvamSpeechText` in `lib/tts/sarvamProtocol.ts` converts any digit left over before the text reaches Sarvam.
- **Streaming.** The relay uses Sarvam's WebSocket (`wss://api.sarvam.ai/text-to-speech/ws`) and sends one sentence at a time, because Sarvam has no context ids. It pings every 25 s, since Sarvam closes an idle socket after a minute. Raw 24 kHz PCM is wrapped in the same WAV as Cartesia. HTTP is the fallback.
- **No timings.** Sarvam returns no word alignment, so the pen keeps the estimated schedule. The WAV length feeds the speech-rate learner and the saved sentence duration for replay and export.
- **Cost.** `SARVAM_USD_PER_1K_CHARS` sets the internal estimate.

Gates: `verify-indian-languages`, `verify-sarvam-tts`, `verify-sarvam-relay`, `verify-hinglish-lesson`, `verify-voice-language`, `verify-settings-persist`. Live probes: `scripts/live/probe-sarvam-voices.mjs` and `scripts/live/probe-indian-languages.ts` (short HTTP and WebSocket samples for all nine regional languages). Lecture lab: `--narration hinglish`.

## Boundaries

- `lib/tts/providerConfig.ts` owns provider, credentials, voices, and model selection.
- `ttsProvider.ts` adapts HTTP and WebSocket generation to the app's sentence protocol. `transcriptionProvider.ts` adapts microphone requests.
- `server.ts` and `handleTtsRequest.ts` enforce the same authentication, grant budgets, cancellation, and usage recording around either provider. Successful generation records the actual provider and model. Failed generation does not record a completed TTS spend; the attempt still consumes the grant's character fuse.
- `StreamingSpeechClient` owns playback, lookahead, pause/stop, capture, and timing, with browser speech (`SpeechSynthesisTTSClient`) as its fallback. The old ElevenLabs module names are compatibility re-exports. The browser requests language and latency preferences; it does not select credentials or a provider.
- `CartesiaContexts` keeps each concurrently generated sentence separate. It assembles 24 kHz signed 16-bit PCM into one WAV at completion. The browser already plays complete sentences, so this retains the existing lookahead policy. ElevenLabs continues to provide MP3.
- Word timestamps map onto the submitted text's character offsets. Character positions inside a word are interpolated. If provider normalization prevents a reliable match, exact timings are omitted and the existing estimated handwriting schedule applies.
- Live capture, uploads, private object keys, replay, and MP4 export accept both WAV and MP3. Existing MP3 objects remain readable. WAV needs more space: uploads allow 8 MiB per sentence, 32 MiB total audio and 36 MiB per request (`lib/scene/turnUploadLimits.ts`, `lib/http/resourceLimits.ts`), about 11 minutes of 24 kHz mono WAV. No concatenation of independent WAV headers is used.

`CARTESIA_USD_PER_1K_CHARS` controls the internal cost estimate (default $0.05). This is a configurable estimate, not an invoice: Cartesia charges credits and effective USD varies with the subscription. ElevenLabs retains its existing rate overrides. Both rates are visible in admin cost reporting.

## Verification

`pnpm --filter @heytutor/tutor verify:speech` exercises both provider contracts, default selection, concurrent contexts, cancellation, malformed/truncated streams, Unicode timestamp alignment, microphone requests, and audio storage. The browser integration test takes Cartesia relay output through lookahead, WAV decoding, timing callbacks, capture, and HTTP fallback while retaining language/latency preferences.

These are deterministic mocked-provider checks. `scripts/live/probe-speech-providers.ts` adds a billable live check for the selected provider: HTTP and WebSocket generation plus transcription. Run with `pnpm --filter @heytutor/tutor exec dotenv -e .env.local -- tsx scripts/live/probe-speech-providers.ts`. Before deployment, audition the rough-incline incident question with the chosen voice, verify microphone dictation, pause/resume, and replay a saved lecture.

## Provider references

Verified against the official documentation on 2026-09-23:

- [Cartesia WebSocket generation](https://docs.cartesia.ai/api-reference/tts/websocket)
- [Cartesia HTTP SSE generation](https://docs.cartesia.ai/api-reference/tts/sse)
- [Audio formats](https://docs.cartesia.ai/build-with-cartesia/capability-guides/tts-output-audio-format)
- [Multilingual voices and locales](https://docs.cartesia.ai/build-with-cartesia/capability-guides/multilingual-voices)
- [Batch transcription](https://docs.cartesia.ai/api-reference/stt/transcribe)
- [Credit pricing](https://docs.cartesia.ai/pricing)

Indian English default voice ID checked against the live Cartesia voice list on 2026-12-25. Simi (`3b554273-4299-48b9-9aaf-eefd438e3941`) is deprecated. The active native `en-IN` voices are Krishna (`c63361f8-d142-4c62-8da7-8f8149d973d6`, conversational) and Aarav (`39d518b7-fd0b-4676-9b8b-29d64ff31e12`, vintage storytelling). Krishna is the built-in Indian English voice. UK (Courtney) and US (Clara) defaults were picked from the live voice catalog on 2026-10-01: native `british` / `en-GB` and `general-american` / `en-US` accents confirmed via the voice-detail API, and one-shot synthesis verified on `sonic-3.6` for each. Krishna synthesis on `sonic-3.6` with locale `en-IN` succeeded on 2026-12-25.
