import { isPhotoQuestion } from "../../lib/input/questionSource";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  lessonNarrationText,
  IncrementalTagParser,
  anchorToTextRect,
  type TutorSegment,
  cancelFrame,
  scheduleFrame,
} from "@heytutor/drawing";
import {
  streamLLMResponse,
  TeachingTransportError,
  TEACHING_HEDGE_AFTER_MS,
  type TeachingAttemptKind,
  type TeachingStartupRetryReason,
  compactConversationHistory,
  tutorDebug,
  resolveApiUrl,
  planSceneDocumentWithRepair,
  revalidateScenePlanWithRepairResult,
  planTurnV3,
  subjectFromRejectedTurnPlanOutcomes,
  planAndSolveProblemV1,
  createFallbackTurnPlanV3,
  inferSceneCapabilities,
  normalizeTutorQuestion,
  questionRequiresVisual,
  classifyDsaQuestion,
  isExplanationOnlyDsaQuestion,
  dsaLessonIncludesCode,
  dsaOpeningPointIds,
  voiceSettingsForDelivery,
  planCodeLessonV1,
  type CodeLessonPlan,
  type DsaTeachingPolicy,
  type ProblemAuthorityV1Response,
  type SceneCandidateValidation,
  type ScenePlanWithRepairResult,
  type TurnPlanRequestOutcome,
  narrationLanguageForVoice,
} from "@heytutor/tutor-core";
import {
  SCENE_ENGINE_VERSION,
  FIGURE_SOURCES,
  type SceneAssertion,
  synthesizeDsaScene,
  isChemistryQuestion,
  isChemistrySceneFamily,
  type RenderScene,
  type SceneArtifactsV3,
  type FigureSource,
  type SceneDocument,
  type TurnPlanV3,
  type ValidationReport,
} from "@heytutor/scene-engine";
import { createTurnTelemetry, measureSceneCandidateValidation, measureSceneSelection } from "@/lib/obs/turnTelemetry";
import { pageLoadTiming } from "@/lib/obs/pageLoadTiming";
import { billingFailureTelemetry, readFailedTurnTelemetry, sceneRequestFailureTelemetry, turnPlanFailureTelemetry, type FailedTurnTelemetry } from "@/lib/obs/failedTurnTelemetry";
import { boardNeedsGeneratedTitle } from "@/lib/boards/boardTitle";
import {
  fetchBoardDetail,
  requestBoardTitle,
  updateBoard,
} from "@/lib/boards/boardsClient";
import { DSA_DIAGRAM_ZONE, MAX_LLM_CONTINUATIONS, STREAM_SEGMENTS_LIVE } from "../../constants";
import {
  dropDiagramRects,
  registerBoardAnchor,
  workColumnRoom,
  workColumnRows,
} from "../../lib/board/boardLayout";
import {
  doubtFigureRefFor,
  doubtFigureTurnScene,
  doubtPageRecord,
  doubtSegment,
  inheritedTeachingContext,
  lessonPageRecord,
  planDoubtPage,
  resumePageRecord,
  resumeTurnScene,
  revealedCodeText,
} from "../../lib/turn/doubtTurn";
import {
  buildDoubtPointingPolicy,
  doubtActiveFigure,
  doubtCodeFrameCells,
  segmentWithoutFocusKeep,
} from "../../lib/turn/doubtPointing";
import {
  codeLessonResumeNote,
  createCodeLessonConductor,
  dsaSegmentNeedsFigure,
  fullyRevealedBlockIds,
} from "../../lib/code-lesson/codeLessonSegments";
import {
  resolveCodeLessonBoardContext,
  resolveDsaFrames,
  type CodeLessonBoardContext,
  type DsaFrameSet,
} from "../../lib/code-lesson/dsaFrames";
import { prettierSyntaxCheck } from "../../lib/code-lesson/prettierSyntaxCheck";
import { recordingAudioCaptureComplete, recordingAudioPersistenceComplete } from "../../lib/turn/recordingAudioCapture";
import { liveTurnSave, type LiveTurnHandle } from "../../lib/turn/liveTurnSave";
import { lessonResumeState } from "../../lib/turn/pausedLessonRestore";
import { buildEarlyLessonOpeningSegment, shouldStartEarlyLessonOpening } from "../../lib/turn/earlyLessonOpening";
import { prepareLessonOpening, shouldPrepareLessonOpening } from "../../lib/turn/lessonOpeningPreparation";
import { isBenignTurnAbort } from "../../lib/turn/turnFailurePolicy";
import {
  markTurnCompleted,
  markTurnExitReason,
  markTurnStarted,
  settleTurnTerminalRecord,
  turnTerminalRecordFor,
} from "../../lib/turn/turnTerminalEvent";
import {
  FALLBACK_DSA_TEACHING_POLICY,
  fetchDsaTeachingPolicy,
} from "../../lib/code-lesson/dsaTeachingPolicyClient";
import { beginTurn, parseBillingFailureFromUnknown, rememberBillingFailure, type BillingFailure } from "@/lib/billing/billingClient";
import { studentBillingMessage } from "@/lib/billing/studentCopy";
import { buildVerifiedDiagramPresentation } from "../../lib/scene/verifiedScenePresentation";
import { finishLessonFigureAdvance, laterFigurePromptOf, lessonFigureStartCues, prepareLessonFigureSegments, type PlannedLessonFigureView } from "../../lib/scene/lessonFigureSequence";
import { lessonFigureResumeSequence, lessonFiguresArtifact, lessonFiguresMayPlan, planLessonFigures } from "../../lib/turn/lessonFigurePlan";
import { fetchVisualNeed } from "../../lib/scene/visualNeedClient";
import { resolveSelectedVisualStatus, resolveVisualRequirement } from "../../lib/scene/visualRequirement";
import { verifiedDiagramHasDrawableInk } from "@heytutor/drawing";
import {
  buildDoubtTeachingPrompt,
  buildResumeTeachingPrompt,
  buildTurnTeachingPrompt,
  figureExampleSpeciesOf,
  resumeLessonUserPrompt,
  resumeInkRetryUserPrompt,
  resumeNextRowY,
} from "../../lib/turn/turnTeachingPrompt";
import { LectureMarkupBuffer } from "../../lib/turn/lectureCueRepair";
import { createStreamedFocusFold } from "../../lib/turn/streamedFocusFold";
import { restoreVerifiedPresentationFromTurn } from "../../lib/scene/restoreVerifiedDiagram";
import { requestReferencePicture, type ReferencePictureResult } from "../../lib/scene/referencePictureClient";
import { referencePictureAllowedForTurn } from "../../lib/scene/referencePicturePolicy";
import { liveSceneSaveFailure } from "@/lib/scene/sceneSaveAdmission";
import {
  buildReferencePicturePresentation,
  isReferencePictureDiagram,
  type ReferencePictureOutcome,
  type StoredReferencePicture,
} from "../../lib/scene/referencePicturePresentation";
import { preloadReferencePictureWithin, REFERENCE_PICTURE_PRELOAD_TIMEOUT_MS } from "../../lib/scene/referencePicturePreload";
import { withScientificStyleNativeRepresentation } from "@/lib/scene/scientificStyleLecture";
import {
  selectFastVerifiedRepresentation,
  type RepresentationTier,
} from "../../lib/scene/representationFallback";
import {
  deriveSceneGate as deriveProductionSceneGate, selectProductionScene, validateProductionSceneCandidate,
  selectProductionNativeSourceRepresentation,
  settleSelectionDegradation,
  type ProductionSceneGate, type ValidatedSceneCandidate,
} from "../../lib/scene/productionSceneSelection";
import {
  applyDeterministicSourceAuthority as applySharedSourceAuthority,
  DOUBT_FIGURE_BUDGET_MS,
  doubtFigureHoldingSegment,
  doubtFigureNeedInput,
  doubtFigureNeedSkip,
  doubtFigurePlannedScene,
  lessonFigureIdInZone,
  planDoubtFigure,
  reconcilePlanWithAuthority,
  requestDoubtFigureNeed,
  selectFastFigure,
  snapshotPresentation,
  storedPageZoneStash,
  zoneInkOccupied,
  type DoubtFigureDrawn,
} from "../../lib/turn/doubtFigurePlan";
import {
  EMPTY_ZONE_STASH,
  returnFigureToZone,
  returnZoneStash,
  swapFigureIn,
  type ZoneStash,
} from "../../lib/scene/figureSwap";
import { returnLessonPage, turnDoubtPage } from "../../lib/board/doubtPage";
import { storedLessonFigurePresentation } from "../../lib/replay/pageFigureSync";
import { runScenePlanningOverlap } from "../../lib/scene/planningOverlap";
import {
  chemistryRefusesPlannerFigure,
  diagramStrategyAllowsFigureSource,
  liveDiagramStrategyDecision,
  strictAdmitsOwningOpticsArchetype,
  type DiagramStrategy,
} from "../../lib/scene/diagramStrategy";
import {
  pickLiveDiagramExampleIds,
  awaitLiveDiagramExamplePicker,
  scenePlannerUrlWithExampleIds,
} from "../../lib/scene/diagramExamplePickerClient";
import {
  SCENE_PLANNER_DEADLINE_MS,
  REQUIRED_DIAGRAM_RETRY_ENABLED,
  OTHER_SUBJECT_BLOCK_FLOW_ENABLED,
  blockFlowEligibleTurn,
  PROBLEM_AUTHORITY_DEADLINE_MS,
  TURN_PLAN_DEADLINE_MS,
  selectBestAvailableTurnPlan,
  turnPlanNeedsNumericAuthority,
  waitForRequiredScenePeers,
} from "../../lib/scene/diagramGeneration";
import { BLOCK_FLOW_REVIEW_TIMEOUT_MS, reviewBlockFlowScene, withRestatedProcess } from "../../lib/scene/blockFlowReview";
import {
  findVerifiedSceneRecovery,
  forgetVerifiedScene,
  recoveryForPlanning,
  rememberVerifiedScene,
} from "../../lib/scene/verifiedSceneRecovery";
import {
  canStreamResumeRepair,
  createEmptySegmentPlanStats,
  createResumeInkGate,
  retryContinuationFetchOnce,
  foldGluedSegment,
  isTeachingResponseIncomplete,
  normalizeSegmentForAlignment,
  shouldRepairResumeWithoutInk,
  shouldRestoreResumeOffer,
} from "../../lib/turn/segmentPlanning";
import type { TutorPhase } from "../../types";
import { isWhiteboardReadyToDraw } from "../../lib/board/whiteboardReady";
import { lessonAdmission } from "../../lib/turn/lessonOwnership";
import { currentPausedLesson } from "../../lib/turn/pausedLessonRestore";
import { reloadStaleTabForQuestion } from "@/lib/client/staleBuild";
import type { HandleQuestionOptions, TurnControlApi, UseTurnLifecycleParams } from "./types";

type PendingQuestionFlushState = {
  pendingQuestion: string | null;
  boardLoaded: boolean;
  hasWhiteboard: boolean;
  phase: TutorPhase;
  turnActive: boolean;
  pendingSegmentCount: number;
};

type TurnContinuationState = {
  turnGeneration: number;
  activeTurnGeneration: number;
  cancelled: boolean;
  aborted: boolean;
};

export function shouldFlushPendingQuestion(state: PendingQuestionFlushState): boolean {
  return Boolean(
    state.pendingQuestion?.trim() &&
      state.boardLoaded &&
      state.hasWhiteboard &&
      state.phase === "idle" &&
      !state.turnActive &&
      state.pendingSegmentCount === 0,
  );
}

export function canContinueTurnAfterAsync(state: TurnContinuationState): boolean {
  return (
    state.turnGeneration === state.activeTurnGeneration &&
    !state.cancelled &&
    !state.aborted
  );
}

export async function awaitCurrentTurn<T>(
  operation: Promise<T>,
  isCurrent: () => boolean,
): Promise<T> {
  const result = await operation;
  if (!isCurrent()) {
    throw new DOMException("turn cancelled", "AbortError");
  }
  return result;
}

/** A queued Ask older than this is not the click that started the turn. */
const QUEUED_ASK_TTL_MS = 60_000;

/**
 * Race a silent first teaching request with a reasoning-off copy. Off unless
 * NEXT_PUBLIC_TEACHING_HEDGE=1: a hedge spends a second paid teaching call,
 * and the per-turn call cap and billing for the losing request are owner
 * decisions.
 */
export const TEACHING_HEDGE_ENABLED = process.env.NEXT_PUBLIC_TEACHING_HEDGE === "1";

/**
 * How long a text only turn may wait, past its scene planning, for a reference
 * picture (default off tier). The route takes 10 to 40 s cold: one query call,
 * a Commons search (6 s cap a query), a download (10 s cap) and the vision
 * judge; a cached query answers at once. 25 s covers a cold Commons hit and its
 * preload while capping what a decline can add to time to first word. A
 * picture started while the scene was still planning has had that time too.
 */
export const REFERENCE_PICTURE_TEXT_ONLY_WAIT_MS = 25_000;

/** Where a turn leaves its save handle once billed, for `handleQuestion`'s finally. */
type LiveTurnSaveExit = { handle: LiveTurnHandle | null };

export function useQuestionHandler(
  params: UseTurnLifecycleParams,
  turnControl: Pick<
    TurnControlApi,
    | "finishLectureUi"
    | "enqueueSegment"
    | "enqueueVerifiedIntro"
    | "processResponseText"
    | "offerPausedLessonResume"
    | "hasPausedLesson"
    | "clearPausedLesson"
  >,
) {
  const {
    sessionId,
    isDraft = false,
    commitDraftBoard,
    boards,
    narrationText,
    boardLoaded,
    whiteboardRef,
    pendingQuestionRef,
    phaseRef,
    cancelRef,
    isPausedRef,
    conversationHistoryRef,
    liveQuestionRef,
    boardPageRef,
    boardShowsStoppedReplayRef,
    setLiveTurnKind,
    turnActiveRef,
    turnGenerationRef,
    turnAbortRef,
    collectedSegmentsRef,
    recordedSegmentsRef,
    rawResponseRef,
    currentTraceIdRef,
    segmentChainRef,
    drawChainRef,
    turnStatsRef,
    segmentPlanStatsRef,
    fbdPhaseMarkedRef,
    fbdPhaseStartedRef,
    activeVerifiedDiagramRef,
    setActiveVerifiedDiagram,
    codeLessonControllerRef,
    lessonFiguresRef,
    boardLayoutRef,
    turnTelemetryRef,
    speedRef,
    fastModeRef,
    familiarityRef,
    voicePreferencesRef,
    pendingVoicePreferencesRef,
    ttsClientRef,
    teachingPrefsRef,
    storedTurnsRef,
    pendingSegmentCountRef,
    setInputInteracted,
    setLiveQuestion,
    setIsPaused,
    setIsReplaying,
    setLastError,
    setBoards,
    setPhase,
    setNarrationText,
    setCurrentSegmentText,
    ensureTTSClient,
    executeCommandWithCancel,
    beginBoardEpoch,
    captureNotesEpoch,
    narrationSinceEpochRef,
    revokeUnreferencedReplayBlobUrls,
    onComplete,
    onError,
    onSpeechStartupStatus,
    onVoiceDegraded,
  } = params;

  const emitError = useCallback((error: { message: string; question: string; billing?: BillingFailure }) => {
    if (error.billing) rememberBillingFailure(error.billing);
    setLastError(error);
    onError?.(error);
  }, [setLastError, onError]);

  const {
    finishLectureUi,
    enqueueSegment,
    enqueueVerifiedIntro,
    processResponseText,
    offerPausedLessonResume,
    hasPausedLesson,
    clearPausedLesson,
  } = turnControl;

  /**
   * The options a question was queued with while the board loaded, keyed to
   * that question: a doubt queued there must still run as a doubt, and a
   * question queued later (an auto-submit) must not inherit them.
   */
  const pendingQuestionOptionsRef = useRef<{
    question: string;
    options: HandleQuestionOptions;
  } | null>(null);
  /**
   * When a question queued behind the board load was asked; telemetry counts
   * from it. Only for the same board, and only for a minute: an older click
   * is a different visit.
   */
  const queuedAskRef = useRef<{ question: string; startedAt: number; boardId: string | null } | null>(null);
  /**
   * The figure in the zone as it was presented, copied before teaching
   * released any of its withheld marks. A doubt that draws its own figure
   * stashes this so the lesson's figure can be returned whole on resume
   * (DIAGRAM_DOUBT_FIGURES). `live` is the object the zone holds.
   */
  const zonePresentationRef = useRef<{
    live: import("@heytutor/drawing").VerifiedDiagram;
    snapshot: { diagram: import("@heytutor/drawing").VerifiedDiagram; introSegments: TutorSegment[] };
  } | null>(null);
  const rememberZonePresentation = (
    presentation: { diagram: import("@heytutor/drawing").VerifiedDiagram; introSegments: TutorSegment[] } | null,
    granted: boolean,
  ) => {
    // Flag off, nothing is copied: the turn is exactly as before.
    const snapshot = presentation && granted ? snapshotPresentation(presentation) : null;
    zonePresentationRef.current = presentation && snapshot ? { live: presentation.diagram, snapshot } : null;
  };

  /**
   * One question, from the Ask click to the end of the turn. `handleQuestion`
   * wraps it so every exit of a billed turn saves (see there).
   */
  const teachQuestion = useCallback(
    async (rawQuestion: string, options: HandleQuestionOptions | undefined, saveExit: LiveTurnSaveExit) => {
      // The turn's telemetry clock starts here, at the Ask click, not after
      // the commit, billing and epoch awaits below.
      const askStartedAt = performance.now();
      const question = normalizeTutorQuestion(rawQuestion);
      // Join the Ask click before any await. Committing the home board and
      // begin-turn used to run first (~1s); Chrome dropped the gesture,
      // AudioContext stayed suspended through planning, and the first spoken
      // beat fell through to silent speechSynthesis.
      ensureTTSClient().unlockAudio?.();
      // A doubt answers on the page it was asked about; see `lib/turn/doubtTurn`.
      const doubt = options?.doubt ?? null;
      // The rest of a lesson a mid-lesson doubt just paused. Mutually exclusive
      // with a doubt: the doubt answers first, then this turn continues.
      const resume = doubt ? null : (options?.resume ?? null);
      // The notes list a doubt under its own title. Under the lesson's question
      // it would stand in for the lesson's notes while it is being taught.
      setLiveQuestion?.(doubt ? doubt.title : question);
      if (!boardLoaded || !isWhiteboardReadyToDraw(whiteboardRef.current)) {
        pendingQuestionRef.current = question;
        pendingQuestionOptionsRef.current = options ? { question, options } : null;
        if (queuedAskRef.current?.question !== question || queuedAskRef.current.boardId !== (sessionId ?? null)) {
          queuedAskRef.current = { question, startedAt: askStartedAt, boardId: sessionId ?? null };
        }
        setInputInteracted(true);
        return;
      }
      const queuedAsk = queuedAskRef.current?.question === question &&
        queuedAskRef.current.boardId === (sessionId ?? null) &&
        askStartedAt - queuedAskRef.current.startedAt <= QUEUED_ASK_TTL_MS
        ? queuedAskRef.current
        : null;
      queuedAskRef.current = null;
      const askOrigin = queuedAsk?.startedAt ?? askStartedAt;
      if (
        phaseRef.current !== "idle" ||
        turnActiveRef.current ||
        pendingSegmentCountRef.current > 0
      ) {
        pendingQuestionRef.current = null;
        return;
      }

      pendingQuestionRef.current = null;
      // Suggestion clicks never go through the input bar, so a lesson started
      // from a card looked untouched until the turn finished saving.
      setInputInteracted(true);
      if (!doubt && !resume) {
        clearPausedLesson();
      }

      tutorDebug("turn", "question submitted", {
        question_preview: question.slice(0, 120),
        board_id: sessionId,
        turn_kind: doubt ? "doubt" : resume ? "resume" : "lesson",
      });

      // Read before anything below resets the turn buffers: which page the
      // doubt answers on. The turn it stopped was saved by its Stop (see
      // `liveTurnSave`), not here, so a doubt refused by billing loses nothing.
      const pageRecord = boardPageRef.current;
      const doubtPage = doubt
        ? planDoubtPage({
            record: pageRecord,
            boardId: sessionId,
            recordedSegmentCount: recordedSegmentsRef.current.length,
            storedTurnCount: storedTurnsRef.current.length,
            afterReplay: doubt.afterReplay,
            hasActiveFigure: Boolean(activeVerifiedDiagramRef.current),
          })
        : null;
      const inherited = doubt
        ? inheritedTeachingContext({
            record: pageRecord,
            boardId: sessionId,
            lessonQuestion: doubt.lessonQuestion,
            storedTurns: storedTurnsRef.current,
          })
        : null;
      const turnGeneration = turnGenerationRef.current + 1;
      turnGenerationRef.current = turnGeneration;
      // From here every exit writes one terminal line: `turn complete` below,
      // or `turn failed {reason}` from handleQuestion's finally.
      const terminal = turnTerminalRecordFor(saveExit);
      markTurnStarted(terminal, turnGeneration);
      onSpeechStartupStatus?.(null);
      onVoiceDegraded?.(false);
      cancelRef.current = false;
      isPausedRef.current = false;
      setIsPaused(false);
      setIsReplaying(false);
      setLastError(null);
      // A language switch made during the last question takes effect here,
      // before this one begins; from now until the turn ends a switch waits.
      const pendingVoice = pendingVoicePreferencesRef?.current;
      if (pendingVoice && voicePreferencesRef && pendingVoicePreferencesRef) {
        pendingVoicePreferencesRef.current = null;
        voicePreferencesRef.current = pendingVoice;
        ttsClientRef.current?.setVoicePreferences?.(pendingVoice);
      }
      // The voice speaking this turn decides the narration language, so the
      // words and the voice can never disagree.
      const turnNarrationLanguage = narrationLanguageForVoice(voicePreferencesRef?.current?.voiceKey);
      turnActiveRef.current = true;
      phaseRef.current = "thinking";
      const abortController = new AbortController();

      // The home board becomes real here: this question writes its row and
      // takes over the URL. Kicked off now, awaited before the board epoch, so
      // the thinking overlay is not waiting on a round trip.
      // A network failure here must not escape as an unhandled rejection: the
      // billing call just below fails on the same network and tells the student.
      const boardCommitStartedAt = performance.now();
      let boardCommitTotalMs: number | null = null;
      let boardCommitResult: "created" | "not_created" | "failed" | "not_called" = "not_called";
      const boardCommitted = (commitDraftBoard
        ? commitDraftBoard()
        : Promise.resolve(false)
      ).then((created) => {
        if (commitDraftBoard) {
          boardCommitTotalMs = Math.round(performance.now() - boardCommitStartedAt);
          boardCommitResult = created ? "created" : "not_created";
        }
        return created;
      }).catch(() => {
        boardCommitTotalMs = Math.round(performance.now() - boardCommitStartedAt);
        boardCommitResult = "failed";
        return false;
      });

      const boardIdForName = sessionId;
      if (boardIdForName) {
        const needsName = boardNeedsGeneratedTitle({
          isDraft,
          title: boards.find((b) => b.id === boardIdForName)?.title,
          persistedTurnCount: storedTurnsRef.current.length,
        });
        if (needsName) {
          // Naming waits on the commit: the row has to exist before it is named.
          void Promise.all([
            requestBoardTitle(doubt ? doubt.lessonQuestion : question),
            boardCommitted,
          ])
            .then(([title]) => {
              if (!title) return;
              void updateBoard(boardIdForName, { title }).then((board) => {
                if (!board) return;
                setBoards((prev) =>
                  prev.map((b) => (b.id === boardIdForName ? { ...b, title: board.title } : b)),
                );
              });
            })
            .catch(() => {
              // ignore — keep "new board" as fallback
            });
        }
      }
      turnAbortRef.current = abortController;
      let turnCancelled = false;
      // Same tick as the phase, so a doubt never shows a frame of blank paper.
      setLiveTurnKind?.(doubt ? "doubt" : resume ? "resume" : "lesson");
      setPhase("thinking");
      setNarrationText("");
      setCurrentSegmentText("");
      collectedSegmentsRef.current = [];
      recordedSegmentsRef.current = [];
      rawResponseRef.current = "";
      // Billing lineage only. After a reload nothing is in memory, so a resume
      // names the trace of the turn that stopped; it saves under its own.
      const previousTraceId = resume
        ? resume.parentTraceId ?? currentTraceIdRef.current ?? undefined
        : doubt ? currentTraceIdRef.current ?? undefined : undefined;
      currentTraceIdRef.current = crypto.randomUUID();
      segmentChainRef.current = Promise.resolve();
      drawChainRef.current = Promise.resolve();
      turnStatsRef.current = { drawMs: 0, ttsChars: 0 };
      segmentPlanStatsRef.current = createEmptySegmentPlanStats();
      revokeUnreferencedReplayBlobUrls();
      if (!doubt && !resume) {
        fbdPhaseMarkedRef.current = false;
        fbdPhaseStartedRef.current = false;
        activeVerifiedDiagramRef.current = null;
        setActiveVerifiedDiagram?.(null);
        codeLessonControllerRef?.current?.reset();
      } else if (doubt && !doubtPage?.figureOnPage && activeVerifiedDiagramRef.current) {
        // Planned but never drawn: the stopped lesson's figure intro had not
        // committed. A doubt pointing at it would trace parts the board lacks.
        activeVerifiedDiagramRef.current = null;
        setActiveVerifiedDiagram?.(null);
        dropDiagramRects(boardLayoutRef.current);
        fbdPhaseMarkedRef.current = false;
        fbdPhaseStartedRef.current = false;
      }
      // Every later save (turns, notes) addresses a board that now exists.
      const boardCommitWaitStartedAt = performance.now();
      await boardCommitted;
      // Replaced while the row was being written: the turn that superseded this
      // one owns the board, the page record and the live question now.
      if (turnGeneration !== turnGenerationRef.current) {
        return;
      }
      // Also where the commit wait ends: the generation check above is
      // synchronous, and gates keep it right after the await.
      const beginTurnStartedAt = performance.now();
      let billed: Awaited<ReturnType<typeof beginTurn>>;
      try {
        billed = await beginTurn({
          traceId: currentTraceIdRef.current!,
          kind: doubt ? "doubt" : resume ? "resume" : "lesson",
          parentTraceId: previousTraceId,
          signal: abortController.signal,
          ownsTurn: () =>
            turnGeneration === turnGenerationRef.current && !abortController.signal.aborted,
        });
      } catch {
        // Transport failures reject. Billing refusals and the 15s timeout return.
        // A stop aborts this signal and moves the generation before we resume.
        // The rejection text can include a URL, so it is not read or logged.
        if (turnGeneration === turnGenerationRef.current && !abortController.signal.aborted) {
          emitError({ message: "network error. check your connection", question });
          if (resume) offerPausedLessonResume(resume);
          finishLectureUi(turnGeneration);
        }
        return;
      }
      // Returned after stop or a newer turn: leave that lesson's error, latch, and page alone.
      if (turnGeneration !== turnGenerationRef.current || abortController.signal.aborted) {
        return;
      }
      if (!billed.ok) {
        const billing = {
          status: billed.status,
          code: billed.code,
          remaining: billed.remaining,
        };
        emitError({ message: studentBillingMessage(billed.code), question, billing });
        // Release this attempt. A newer generation is left running.
        if (resume) offerPausedLessonResume(resume);
        finishLectureUi(turnGeneration);
        return;
      }
      // Billed: from here every exit saves this turn (`handleQuestion`'s
      // finally, or Stop). The id is minted now; rows go out as they are taught.
      const liveSave = sessionId
        ? liveTurnSave().begin({
            owner: cancelRef,
            generation: turnGeneration,
            boardId: sessionId,
            traceId: currentTraceIdRef.current,
            kind: doubt ? "doubt" : resume ? "resume" : "lesson",
            question: doubt ? doubt.title : question,
            preview: doubt ? doubt.lessonQuestion : resume ? resume.lessonQuestion : question,
            speedMultiplier: speedRef.current,
            continuesBoard: doubt ? (doubtPage?.continuesBoard ?? false) : Boolean(resume),
          })
        : null;
      saveExit.handle = liveSave;
      // Read after the billing checks, which are synchronous: the gates keep
      // nothing between the begin-turn await and its refusal branch.
      const beginTurnMs = performance.now() - beginTurnStartedAt;
      // A doubt and a resume keep the page. Only a fresh lesson snapshots it
      // into the notes and clears it.
      let boardEpochMs: number | null = null;
      const boardEpochStartedAt = performance.now();
      if (!doubt && !resume) {
        await beginBoardEpoch();
        boardEpochMs = performance.now() - boardEpochStartedAt;
        if (turnGeneration !== turnGenerationRef.current) {
          return;
        }
        // A fresh page: nothing a stopped replay left is on the board now.
        boardShowsStoppedReplayRef.current = false;
      }
      // lesson-figure-finish:begin
      // A Stop cut a lesson advance part way (review F2): figure 1 half erased
      // or figure k part drawn, while the saved cue makes replay stand figure
      // k whole. The doubt or resume on this page draws it whole first, before
      // anything reads the zone, so live teaches on the figure replay shows.
      if ((doubt || resume) && lessonFiguresRef?.current?.pendingIntro()) {
        const finished = await finishLessonFigureAdvance(whiteboardRef.current, boardLayoutRef.current, lessonFiguresRef.current, {
          shouldCancel: () => !canContinueTurnAfterAsync({
            turnGeneration,
            activeTurnGeneration: turnGenerationRef.current,
            cancelled: cancelRef.current,
            aborted: abortController.signal.aborted,
          }),
          executeCommand: executeCommandWithCancel,
        });
        if (turnGeneration !== turnGenerationRef.current) {
          return;
        }
        if (finished) {
          activeVerifiedDiagramRef.current = finished.diagram;
          setActiveVerifiedDiagram?.(finished.diagram);
          for (const anchor of finished.diagram.anchors) {
            registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
          }
          tutorDebug("draw", "lesson figure advance finished", { figure_id: finished.id });
        }
      }
      // lesson-figure-finish:end
      // Set after the epoch: the page it captured belongs to the previous
      // question, and a doubt raised meanwhile still names the lesson it stops.
      liveQuestionRef.current = doubt
        ? doubt.lessonQuestion
        : resume
          ? resume.lessonQuestion
          : question;
      // What the notes page held so far; a fresh page files this turn's own words under the doubt page (round 3 N5).
      const notesNarrationAtTurnStart = narrationSinceEpochRef?.current ?? "";
      // The figure in the zone while the doubt teaches, named on its save so
      // the server can check the doubt's pointing against it (lane A).
      const doubtFrames = codeLessonControllerRef?.current?.getActivePlan()
        ? codeLessonControllerRef.current.frames
        : null;
      const pointsAtFigure = doubt
        ? doubtFigureRefFor({
            record: pageRecord,
            boardId: sessionId,
            afterReplay: doubt.afterReplay,
            figureOnPage: doubtPage?.figureOnPage ?? false,
            storedTurns: storedTurnsRef.current,
            activeDiagram: activeVerifiedDiagramRef.current,
            codeLessonFrameIndex: doubtFrames?.getSet() ? doubtFrames.currentIndex() : null,
            // doubt-lesson-figure:begin
            // A lesson's later figure in the zone (live after an advance, or
            // rebuilt by a restore): the save names it, and the server
            // rebuilds that figure from the lesson's stored row.
            lessonFigureId: lessonFigureIdInZone(lessonFiguresRef?.current?.views() ?? [], activeVerifiedDiagramRef.current),
            // doubt-lesson-figure:end
          })
        : null;
      const doubtRecordInput = doubt
        ? {
            boardId: sessionId,
            lessonQuestion: doubt.lessonQuestion,
            title: doubt.title,
            continuesBoard: doubtPage?.continuesBoard ?? false,
            figureDrawn: doubtPage?.figureOnPage ?? false,
            turnPlan: inherited?.turnPlan ?? null,
            solverProjection: inherited?.solverProjection ?? null,
            replaces: pageRecord,
            pointsAtFigure,
          }
        : null;
      const page = doubtRecordInput
        ? doubtPageRecord(doubtRecordInput)
        : resume
          ? resumePageRecord({
              boardId: sessionId,
              lessonQuestion: resume.lessonQuestion,
              // Ink, not a plan: a figure Stop caught before its first beat is
              // drawn by this turn and marks the page when it commits.
              figureDrawn: resume.figureDrawn,
              turnPlan: resume.turnPlan,
              solverProjection: resume.solverProjection,
              scene: resume.scene,
            })
        : lessonPageRecord(sessionId, question);
      boardPageRef.current = page;
      // A doubt's own figure still stands in the zone: the lesson figure it
      // replaced stays stashed until the lesson resumes, whatever is asked first.
      if (doubt && !page.zoneStash && pageRecord?.zoneStash && pageRecord.boardId === page.boardId) {
        page.zoneStash = pageRecord.zoneStash;
      }
      const inheritedFailureTelemetry = readFailedTurnTelemetry(
        resume?.scene?.sceneArtifacts && typeof resume.scene.sceneArtifacts === "object"
          ? (resume.scene.sceneArtifacts as Record<string, unknown>).failureTelemetry : undefined,
      );
      page.failureTelemetry = { subject: inheritedFailureTelemetry?.subject ?? "other" };
      liveSave?.setPage(page);
      // What a Continue after a reload cannot rebuild from the saved turns.
      if (resume) liveTurnSave().setResumeState(cancelRef, turnGeneration, lessonResumeState(resume.solverProjection));

      const isCurrentTurn = () =>
        canContinueTurnAfterAsync({
          turnGeneration,
          activeTurnGeneration: turnGenerationRef.current,
          cancelled: cancelRef.current,
          aborted: abortController.signal.aborted,
        });
      const throwIfTurnCancelled = () => {
        if (!isCurrentTurn()) {
          throw new DOMException("turn cancelled", "AbortError");
        }
      };
      const setPhaseIfCurrent = (next: TutorPhase) => {
        if (!isCurrentTurn()) {
          return;
        }
        phaseRef.current = next;
        setPhase(next);
      };

      throwIfTurnCancelled();

      const tel = createTurnTelemetry({ originPerf: askOrigin });
      turnTelemetryRef.current = tel;
      const turnTraceId = currentTraceIdRef.current;
      if (turnTraceId) {
        tel.setTrace(turnTraceId, sessionId ?? undefined);
      }
      // A tab closed mid planning still sends what was measured so far. A turn
      // replaced or thrown before its flush lets go at the next page event.
      tel.watchPageLifecycle(
        () => turnTelemetryRef.current === tel && turnGeneration === turnGenerationRef.current,
      );
      // Durations only: no question text rides on startup telemetry.
      tel.mark("startup-ask", {
        pre_telemetry_ms: tel.durationMs(),
        queued_for_board_ms: queuedAsk ? Math.round(askStartedAt - queuedAsk.startedAt) : 0,
        board_commit_ms: Math.round(beginTurnStartedAt - boardCommitWaitStartedAt),
        // Full callback and remaining await overlap; never add these durations.
        // This is not a server-only POST/create duration. False may mean no draft.
        board_commit_total_ms: boardCommitTotalMs,
        board_commit_called: Boolean(commitDraftBoard),
        board_commit_result: boardCommitResult,
        begin_turn_ms: Math.round(beginTurnMs),
        board_epoch_ms: boardEpochMs === null ? null : Math.round(boardEpochMs),
        turn_kind: doubt ? "doubt" : resume ? "resume" : "lesson",
      });
      // `total_duration_ms` and every mark count from the Ask click now.
      tel.meta({
        telemetry_origin: "ask",
        diagram_strategy_assigned: billed.diagramStrategy,
        ...pageLoadTiming.claimFirstTurnMeta(askOrigin),
      });
      const thinkingSpan = tel.span("thinking");
      let thinkingEnded = false;

      const endThinking = (metadata?: Record<string, unknown>) => {
        if (thinkingEnded) {
          return;
        }

        thinkingEnded = true;
        thinkingSpan.end(metadata);
      };

      const wsSpan = tel.span("websocket-connect");
      let wsEnded = false;

      const endWsConnect = (metadata: Record<string, unknown>) => {
        if (wsEnded) {
          return;
        }

        wsEnded = true;
        wsSpan.end(metadata);
      };

      // Re-arm the graph the Ask click already held. Planning can last a
      // minute; this does not replace unlocking inside the gesture.
      const tts = ensureTTSClient();
      if (!isPausedRef.current) tts.unlockAudio?.();

      // The verified semantic scene engine is the only diagram generation path.
      setPhaseIfCurrent("planning");
      const plannerSpan = tel.span("planner");
      const plannerStartedAt = Date.now();

      void tts.prewarm({
        traceId: turnTraceId ?? undefined,
        sessionId: sessionId ?? undefined,
        onConnect: ({ ms, ok }) => {
          endWsConnect({
            latency_ms: Math.round(ms),
            ok,
          });
        },
      });

      let sceneV2Document: SceneDocument | Record<string, unknown> | null = null;
      let sceneV2Report: ValidationReport | null = null;
      let sceneV2RenderScene: RenderScene | null = null;
      let sceneV2IntroSegments: TutorSegment[] | null = null;
      /** The intro is the rest of a figure a Stop cut off: drawn, never saved. */
      let resumeIntroRemainder = false;
      let sceneVisualStatus: "validated" | "text_only" | "retry_required" = "text_only";
      let sceneV2Repaired = false;
      let sceneArtifacts: (SceneArtifactsV3 & {
        diagramStrategy?: DiagramStrategy;
        diagramSubject?: import("@heytutor/tutor-core").DiagramSubject;
        referencePicture?: StoredReferencePicture;
        referencePictureOutcome?: ReferencePictureOutcome;
        lessonFigures?: import("@/lib/boards/lessonFigures").LessonFiguresArtifact;
      }) | null = null;
      let representationTier: RepresentationTier | null = null;
      // lesson-figures-state:begin
      // The lesson's own scene families, read by its gate (lesson figures only).
      let lessonSceneFamilies: readonly string[] = [];
      // lesson-figures-state:end
      let representationNonMetric = false;
      let representationReason: string | null = null;
      let representationFamily: string | null = null;
      let figureSource: FigureSource = "text_only";
      let exactDegradation: NonNullable<SceneArtifactsV3["degradation"]> | undefined;
      let turnPlan: TurnPlanV3 | null = null;
      let problemAuthority: ProblemAuthorityV1Response | null = null;
      let turnPlanMs = 0;
      let sceneRequestFailure: Pick<FailedTurnTelemetry, "stage" | "code"> | undefined;

      const plannerUrl = resolveApiUrl("/api/chat");

      // DSA questions take the code-lesson lane: a pre-validated CodeLessonPlan
      // plus a deterministic structure diagram replace the numeric TurnPlanV3 /
      // solver pipeline. If the code planner fails (including its one repair
      // attempt), the question falls through to the standard lesson unchanged.
      let codeLesson: CodeLessonPlan | null = null;
      // Jev's choice counts only if it arrived before the teaching prompt is
      // built. The default policy is always a complete lesson.
      const dsaTeachingPolicy: { current: DsaTeachingPolicy | null } = { current: null };
      let dsaFrameSet: DsaFrameSet | null = null;
      let dsaProofAssertions: SceneAssertion[] = [];
      const dsaClassification = classifyDsaQuestion(resume?.lessonQuestion ?? question);
      const earlyOpeningStarted = STREAM_SEGMENTS_LIVE && shouldStartEarlyLessonOpening({
        kind: doubt ? "doubt" : resume ? "resume" : "lesson",
        isDsa: dsaClassification.isDsa,
        admitted: true,
        current: isCurrentTurn(),
        paused: isPausedRef.current,
      });
      let earlyOpeningWaitPhase: "planning" | "thinking" | null = earlyOpeningStarted ? "planning" : null;
      if (earlyOpeningStarted) {
        // Fixed acknowledgement only: figure selection and useful teaching
        // below still receive the same original inputs and authority gates.
        page.earlyOpeningStarted = true;
        liveTurnSave().setResumeState(cancelRef, turnGeneration, { v: 1, earlyOpeningOnly: true });
        tel.mark("early-lesson-opening-queued", { early_opening: true });
        tel.meta({ early_lesson_opening: true });
        enqueueSegment(buildEarlyLessonOpeningSegment(turnNarrationLanguage), turnGeneration);
        // The acknowledgement owns only its spoken beat, not the wait for
        // planning/teaching. A replaced turn must never reset its successor.
        void segmentChainRef.current.then(() => {
          if (earlyOpeningWaitPhase && phaseRef.current === "speaking") setPhaseIfCurrent(earlyOpeningWaitPhase);
        }, () => {});
      }
      let openingPreparationAttempted = false;
      const prepareOriginalOpening = (authoritativePlan?: TurnPlanV3) => {
        if (openingPreparationAttempted || !STREAM_SEGMENTS_LIVE || !shouldPrepareLessonOpening({
          kind: doubt ? "doubt" : resume ? "resume" : "lesson",
          isDsa: dsaClassification.isDsa, earlyAcknowledgement: earlyOpeningStarted,
          current: isCurrentTurn(), paused: isPausedRef.current,
        })) return;
        const opening = prepareLessonOpening({ question, narrationLanguage: turnNarrationLanguage,
          turnPlan: authoritativePlan, authoritySettled: authoritativePlan !== undefined });
        if (!opening?.narration.trim() || !tts.prefetchSegment) return;
        // No enqueue/save/playback here. A rejected, cancelled, or silent
        // teaching attempt must remain silent. The normal final prefetch is
        // retained: the TTS client deduplicates it, or retries a lost prefetch.
        try {
          tts.prefetchSegment(opening.narration, {
            traceId: turnTraceId ?? undefined, sessionId: sessionId ?? undefined,
            voiceSettings: voiceSettingsForDelivery(opening.delivery),
          });
          openingPreparationAttempted = true;
          // The provider can decline lookahead; this is not an audio-ready receipt.
          tel.mark("lesson-opening-prefetch-requested", { stage: authoritativePlan ? "authority" : "question" });
        } catch {
          // Optional preparation cannot prevent the unchanged final path.
        }
      };
      prepareOriginalOpening();
      let diagramSubject: import("@heytutor/tutor-core").DiagramSubject = "other";
      let diagramStrategySubject: import("@heytutor/tutor-core").DiagramSubject = "other";
      let plannedSubject: string | undefined;
      let turnPlanAccepted = false;
      let diagramStrategyDecision = liveDiagramStrategyDecision({
        assignedStrategy: billed.diagramStrategy,
        subject: diagramStrategySubject,
        strictSubjects: billed.diagramStrictSubjects, opticsArchetypeInStrict: billed.opticsArchetypeInStrict,
        chemistryLane: false,
        codeLesson: dsaClassification.isDsa,
        dsa: dsaClassification.isDsa,
        doubt: Boolean(doubt || resume),
      });
      tel.meta({ diagram_strategy: diagramStrategyDecision.strategy });
      if (resume && page.turn.scene) {
        const prior = page.turn.scene.sceneArtifacts;
        page.turn.scene = {
          ...page.turn.scene,
          sceneArtifacts: {
            ...(typeof prior === "object" && prior !== null && !Array.isArray(prior) ? prior : {}),
            diagramStrategy: diagramStrategyDecision.strategy,
          },
        };
      }
      const explanationOnlyDsa = dsaClassification.isDsa &&
        isExplanationOnlyDsaQuestion(resume?.lessonQuestion ?? question);
      // Resolve the walk-through first, so the program can be planned against
      // the algorithm the board will actually draw.
      let boardContext: CodeLessonBoardContext | null = null;
      // Fresh lessons and an undrawn code Continue use the same captured
      // plan and compiler authority. The page still withholds this planned
      // scene until the queued verified intro actually commits.
      let rebuildingCodeIntro = false;
      const rebuildCodeScene = () => {
        const capturedPlan = codeLesson;
        if (!capturedPlan) return false;
        const firstTraceFrame = dsaFrameSet?.scenes.frames[0] ?? null;
        const dsaScene = firstTraceFrame
          ? null
          : synthesizeDsaScene(capturedPlan.diagramHint, {
              question,
              compile: { viewport: DSA_DIAGRAM_ZONE },
            });

        if (dsaFrameSet && firstTraceFrame) {
          sceneV2Document = {
            ...firstTraceFrame.document,
            source: {
              ...firstTraceFrame.document.source,
              nonMetric: dsaFrameSet.nonMetric,
              representationTier: dsaFrameSet.tier,
            },
          };
          sceneV2RenderScene = firstTraceFrame.renderScene;
          sceneV2Report = firstTraceFrame.validationReport;
          sceneVisualStatus = "validated";
          representationTier = dsaFrameSet.tier;
          representationNonMetric = dsaFrameSet.nonMetric;
          representationReason = dsaFrameSet.reason;
          figureSource = "dsa_trace";
          dsaProofAssertions = firstTraceFrame.document.assertions;
          tutorDebug("planner", "dsa walk-through frames", {
            algorithm_id: dsaFrameSet.algorithmId,
            frame_source: dsaFrameSet.frameSource,
            frame_count: dsaFrameSet.frames.length,
            example_source: dsaFrameSet.exampleSource,
            structure: dsaFrameSet.structure,
          });
        } else if (dsaScene) {
          // Stamp the tier onto the source so the shared presentation names
          // and captions the figure like other qualitative representations.
          sceneV2Document = {
            ...dsaScene.document,
            source: {
              ...dsaScene.document.source,
              nonMetric: true,
              representationTier: dsaScene.tier,
            },
          };
          sceneV2RenderScene = dsaScene.renderScene;
          sceneV2Report = dsaScene.validationReport;
          sceneVisualStatus = "validated";
          representationTier = dsaScene.tier;
          representationNonMetric = true;
          representationReason = dsaScene.reason;
          figureSource = "dsa_trace";
          dsaProofAssertions = dsaScene.document.assertions;
        } else {
          // An unsupported hint never blocks the lesson: the code panel and
          // narration still teach, the canvas just stays empty.
          sceneVisualStatus = "text_only";
          sceneV2Document = null;
          sceneV2RenderScene = null;
          sceneV2Report = null;
          figureSource = "text_only";
          representationTier = null;
          representationNonMetric = false;
          dsaProofAssertions = [];
          representationReason = "dsa_hint_unsupported";
        }
        // The code lane must pass the same source/size/proof admission as the
        // standard lane before any ink is presented. Otherwise the live board
        // can claim validated/dsa_trace while save deliberately removes it.
        const saveFailure = sceneV2Document && representationTier
          ? liveSceneSaveFailure({ document: sceneV2Document as SceneDocument, question, turnPlan, tier: representationTier })
          : null;
        if (saveFailure) {
          sceneVisualStatus = resolveSelectedVisualStatus(turnPlan?.visualRequirement ?? "optional", false);
          sceneV2Document = null;
          sceneV2RenderScene = null;
          sceneV2Report = null;
          dsaFrameSet = null;
          dsaProofAssertions = [];
          representationTier = null;
          representationNonMetric = false;
          figureSource = "text_only";
          representationReason = "code_scene_save_refused";
          tutorDebug("planner", "code figure would fail the lecture save", { reason: saveFailure });
        }
        sceneArtifacts = {
          schemaVersion: "scene-artifacts/v3",
          turnPlan,
          problemIR: null,
          solverResult: null,
          solverAuthority: null,
          figureSource,
          diagramStrategy: diagramStrategyDecision.strategy,
          diagramSubject,
          representationTier: representationTier ?? undefined,
          nonMetric: representationTier ? representationNonMetric : undefined,
          candidates: [],
          selectedCandidateId: null,
          selectionReason: representationReason ?? "code_lesson",
          diagramResultStatus: sceneVisualStatus === "validated" ? "ready" : sceneVisualStatus === "retry_required" ? "retry_required" : "text_only",
          proofObligations: dsaProofAssertions.map((assertion) => ({
            id: assertion.id,
            predicate: assertion.predicate,
            inputs: [...assertion.entities],
            expected: assertion.expected,
            severity: assertion.severity === "warning" ? "warning" as const : "fatal" as const,
          })),
          budgets: {
            deadlineMs: SCENE_PLANNER_DEADLINE_MS,
            planMs: Date.now() - plannerStartedAt,
            candidatesMs: 0,
          },
        };
        tutorDebug("planner", "dsa scene synthesis", {
          structure: dsaScene?.structure ?? capturedPlan.diagramHint.structure ?? null,
          compiled: dsaScene !== null,
          primitive_count: dsaScene?.renderScene.primitives.length ?? 0,
        });
        return sceneVisualStatus === "validated";
      };

      if (resume) {
        turnPlan = resume.turnPlan;
        if (resume.codeLesson) {
          codeLesson = codeLessonControllerRef?.current?.getActivePlan() ?? null;
          dsaFrameSet = codeLessonControllerRef?.current?.frames.getSet() ?? null;
        }
        if (resume.scene) {
          sceneV2Document = (resume.scene.sceneDocument as SceneDocument | Record<string, unknown> | null) ?? null;
          sceneVisualStatus =
            resume.scene.visualStatus === "validated" || resume.scene.visualStatus === "retry_required"
              ? resume.scene.visualStatus
              : "text_only";
          sceneArtifacts = (resume.scene.sceneArtifacts as SceneArtifactsV3 | null) ?? null;
          figureSource = sceneArtifacts?.figureSource ?? "text_only";
        }
        if (codeLesson && !resume.figureDrawn) {
          rebuildingCodeIntro = true;
          rebuildCodeScene();
        }
      } else if (!doubt && dsaClassification.isDsa) {
        boardContext = resolveCodeLessonBoardContext(question);
        // New and Revision already have fixed motivation rules. Only Normal
        // needs a semantic choice, and it runs beside the code planner.
        if (familiarityRef.current === "normal") {
          void fetchDsaTeachingPolicy({
            url: resolveApiUrl("/api/dsa-teaching-policy"),
            question,
            familiarity: familiarityRef.current,
            technique: boardContext?.context.familyId ?? null,
            traceId: turnTraceId,
            signal: abortController.signal,
          }).then((policy) => {
            dsaTeachingPolicy.current = policy;
          });
        }
        const codeLessonResponse = await awaitCurrentTurn(
          planCodeLessonV1(question, {
            proxyUrl: plannerUrl,
            sessionId: sessionId ?? undefined,
            traceId: turnTraceId ?? undefined,
            signal: abortController.signal,
            timeoutMs: SCENE_PLANNER_DEADLINE_MS,
            fastMode: fastModeRef.current,
            syntaxCheck: prettierSyntaxCheck,
            ...(boardContext ? { context: boardContext.context } : {}),
          }).catch(() => null),
          isCurrentTurn,
        );
        codeLesson = codeLessonResponse?.plan ?? null;
        tutorDebug("planner", "code lesson lane", {
          classified: dsaClassification.confidence,
          language: dsaClassification.language,
          board_family: boardContext?.context.familyId ?? null,
          plan_accepted: codeLesson !== null,
          section_count: codeLesson?.sections.length ?? 0,
          elapsed_ms: codeLessonResponse?.elapsedMs ?? null,
        });
      }

      // Reference pictures (default off): a real labelled diagram when no
      // verified figure is drawn, including an empty-zone doubt. Never on a
      // resume or a code board. The request starts once the plan wants a figure,
      // so it runs while the scene plans, and is used only if no verified
      // figure is drawn.
      const referencePictureAllowed = referencePictureAllowedForTurn({
        granted: billed.referencePicture === true, doubt: Boolean(doubt), resume: Boolean(resume),
        dsa: dsaClassification.isDsa, codeBoard: Boolean(codeLessonControllerRef?.current?.getActivePlan()),
        emptyZone: !activeVerifiedDiagramRef.current, zoneOccupied: zoneInkOccupied(boardLayoutRef.current),
      });
      type PendingReferencePicture = {
        promise: Promise<ReferencePictureResult>;
        controller: AbortController;
        startedAt: number;
        speculative: boolean;
        required: boolean;
      };
      // Asserted, not narrowed to null: the closures below assign both.
      let referencePicturePending = null as PendingReferencePicture | null;
      let referencePictureOutcome = null as ReferencePictureOutcome | null;
      let referencePictureShown: StoredReferencePicture | null = null;
      let earlyChemistryLane = false;
      const startReferencePicture = (speculative: boolean) => {
        // Final native source proof precedes any paid reference acquisition.
        if (speculative && billed.scientificStyle !== undefined) return;
        if (referencePicturePending || !referencePictureAllowed) return;
        const controller = new AbortController();
        const abortWithTurn = () => controller.abort();
        if (abortController.signal.aborted) controller.abort();
        else abortController.signal.addEventListener("abort", abortWithTurn, { once: true });
        // Install the owner before the client can deliver progress. The callback
        // may update only this current, still-pending turn, never a late result.
        const pending: PendingReferencePicture = {
          promise: Promise.resolve({ status: "unavailable", reason: "not_started" }),
          controller, startedAt: Date.now(), speculative, required: false,
        };
        referencePicturePending = pending;
        pending.promise = requestReferencePicture({
          question,
          subject: diagramSubject,
          boardId: sessionId,
          traceId: turnTraceId,
          signal: controller.signal,
          onRequirement: (required) => {
            if (!isCurrentTurn() || controller.signal.aborted || referencePictureOutcome) return;
            pending.required ||= required;
            if (!pending.required) return;
            const scene = page.turn.scene ?? {
              sceneDocument: null, sceneEngineVersion: SCENE_ENGINE_VERSION,
              validationReport: null, visualStatus: "text_only",
              sceneArtifacts: null,
            };
            const prior = scene.sceneArtifacts;
            const artifacts = typeof prior === "object" && prior !== null && !Array.isArray(prior) ? prior : {};
            // Stop takes its snapshot directly from the page, including while
            // planning or waiting. Retain progress there before the final result.
            page.turn.scene = { ...scene, sceneArtifacts: {
              ...artifacts,
              referencePictureOutcome: {
                attempted: true, status: "skipped", reason: "wait_in_progress",
                ms: Date.now() - pending.startedAt, speculative: pending.speculative,
                required: true,
              },
            } };
          },
        }).finally(() => abortController.signal.removeEventListener("abort", abortWithTurn));
        tel.mark("reference-picture-requested", { speculative, subject: diagramSubject });
      };
      // A verified figure won, or the turn left before teaching: stop paying.
      const abandonReferencePicture = (reason: string) => {
        const pending = referencePicturePending;
        if (!pending || referencePictureOutcome) return;
        pending.controller.abort();
        referencePictureOutcome = { attempted: true, status: "skipped", reason, ms: Date.now() - pending.startedAt, speculative: pending.speculative, ...(pending.required ? { required: true } : {}) };
      };

      if (codeLesson && !resume) {
        turnPlan = createFallbackTurnPlanV3(question);
        dsaFrameSet = resolveDsaFrames(question, codeLesson.diagramHint, codeLesson);
        rebuildCodeScene();
      } else if (!doubt && !resume) {
        // A doubt or a resume plans nothing: the page already carries the
        // lesson's figure and rows, and the plan its numbers came from is
        // inherited below.
        const recentConversation = compactConversationHistory(
          conversationHistoryRef.current,
          { maxTurns: 3, lastAssistantChars: 400, olderAssistantChars: 180 },
        )
          .map((exchange) => `User: ${exchange.user}\nTutor: ${exchange.assistant}`)
          .join("\n\n");
        // A repeated phrase can refer to a different figure after prior turns.
        // Reuse of a context-free scene would skip both the contextual turn
        // planner and Jev's visual assessment for this follow-up.
        // A recovered chemistry scene, or one with no recorded subject, plans afresh.
        let recoveredScene = recentConversation
          ? null
          : recoveryForPlanning(findVerifiedSceneRecovery(question, storedTurnsRef.current, {
              boardId: sessionId,
            }));
        let problemAuthorityPromise: Promise<ProblemAuthorityV1Response | null> | null = null;
        let visualNeedPromise: ReturnType<typeof fetchVisualNeed> | null = null;
        let diagramExampleIds: string[] = [];
        let diagramExamplePickerSettled = false;
        let diagramExamplePickerPromise: Promise<void> | null = null;
        let diagramExamplePickerWaitStartedAt: number | null = null;
        const startDiagramExamplePicker = (plan: TurnPlanV3) => {
          const capabilities = inferSceneCapabilities(question, { turnPlan: plan });
          const chemistryLane = capabilities.families.some(isChemistrySceneFamily) ||
            isChemistryQuestion(question);
          earlyChemistryLane = chemistryLane;
          const decision = liveDiagramStrategyDecision({
            assignedStrategy: billed.diagramStrategy,
            subject: diagramStrategySubject,
            strictSubjects: billed.diagramStrictSubjects, opticsArchetypeInStrict: billed.opticsArchetypeInStrict,
            chemistryLane,
            codeLesson: false,
            dsa: dsaClassification.isDsa,
            doubt: false,
          });
          diagramStrategyDecision = decision;
          tel.meta({ diagram_strategy: decision.strategy });
          if (!decision.usePickedExamples || recoveredScene || plan.visualRequirement === "none") {
            diagramExamplePickerSettled = true;
            return;
          }
          const pickerSpan = tel.span("diagram-example-picker", "planner");
          diagramExamplePickerPromise = pickLiveDiagramExampleIds({
            question,
            plan,
            subject: diagramSubject,
            traceId: turnTraceId ?? undefined,
            sessionId: sessionId ?? undefined,
            signal: abortController.signal,
            fastMode: fastModeRef.current,
          }).then((picked) => {
            diagramExamplePickerSettled = true;
            diagramExampleIds = picked.ids;
            pickerSpan.end({
              status: picked.status,
              elapsed_ms: picked.elapsedMs,
              picked_count: picked.ids.length,
              critical_path_wait_ms: diagramExamplePickerWaitStartedAt === null ? 0 : Date.now() - diagramExamplePickerWaitStartedAt,
            });
          });
        };
        // ProblemIR runs alongside the visual decision and, when it is slow,
        // alongside speculative scene candidates; its span records its own cost.
        const traceProblemAuthority = (
          operation: Promise<ProblemAuthorityV1Response | null>,
        ): Promise<ProblemAuthorityV1Response | null> => {
          const problemIrSpan = tel.span("problem-ir", "planner");
          return operation.then(
            (authority) => {
              problemIrSpan.end({ ok: authority !== null });
              return authority;
            },
            (error: unknown) => {
              problemIrSpan.end({ ok: false });
              throw error;
            },
          );
        };

        if (recoveredScene) {
          turnPlanAccepted = true;
          turnPlan = recoveredScene.turnPlan;
          // The recovered scene's recorded subject; recoveryForPlanning admitted it.
          diagramSubject = recoveredScene.subject ?? diagramSubject;
          // The block diagram test reads the recorded subject too, so a recovered
          // block diagram is judged by the rules that admitted it.
          plannedSubject = recoveredScene.subject ?? undefined;
          problemAuthorityPromise = traceProblemAuthority(planAndSolveProblemV1(question, turnPlan, {
            proxyUrl: plannerUrl,
            sessionId: sessionId ?? undefined,
            traceId: turnTraceId ?? undefined,
            signal: abortController.signal,
            timeoutMs: Math.min(PROBLEM_AUTHORITY_DEADLINE_MS, SCENE_PLANNER_DEADLINE_MS),
            fastMode: fastModeRef.current,
          }));
          tutorDebug("planner", "found verified scene recovery candidate", {
            source: recoveredScene.source,
          });
        } else {
          // Resolve visual need alongside the turn planner. Jev supplies no geometry.
          visualNeedPromise = fetchVisualNeed({
            url: resolveApiUrl("/api/visual-need"),
            question,
            conversationContext: recentConversation,
            traceId: turnTraceId,
            signal: abortController.signal,
          });
          const turnPlanStartedAt = Date.now();
          const turnPlanSpan = tel.span("turn-plan", "planner");
          const turnPlanOutcomes: TurnPlanRequestOutcome[] = [];
          // Set when any attempt returns a plan. A later losing lane must not
          // leave transport_error on the turn if planning stops before the
          // assignment below.
          let turnPlanAdmitted = false;
          // A cancelled or failed turn plan still closes its span.
          const closeTurnPlanSpanOnFailure = (error: unknown): never => {
            turnPlanSpan.end({ aborted: true });
            throw error;
          };
          const plannedTurn = await awaitCurrentTurn(planTurnV3(question, {
            proxyUrl: plannerUrl,
            sessionId: sessionId ?? undefined,
            traceId: turnTraceId ?? undefined,
            signal: abortController.signal,
            timeoutMs: TURN_PLAN_DEADLINE_MS,
            conversationContext: recentConversation,
            fastMode: fastModeRef.current,
            classifySubject: (billed.diagramStrictSubjects?.length ?? 0) > 0,
            // lesson-figures-ask:begin
            // The plan may name later views in words; off, the prompt is byte-identical.
            lessonFigures: billed.lessonFigures === true && !doubt && !resume && !dsaClassification.isDsa,
            // lesson-figures-ask:end
            onRequestOutcome: (outcome) => {
              if (outcome.abortReason) {
                tel.mark("planner-request-aborted", {
                  planner: "turn_plan", phase: outcome.phase, lane: outcome.lane, request_kind: outcome.requestKind,
                  abort_reason: outcome.abortReason, elapsed_ms: outcome.elapsedMs, planner_request_id: outcome.requestId,
                });
              }
              if (outcome.code === "accepted") turnPlanAdmitted = true;
              if (turnPlanOutcomes.length < 3) turnPlanOutcomes.push(outcome);
              const previous = page.failureTelemetry ?? { subject: "other" };
              page.failureTelemetry = readFailedTurnTelemetry({
                ...previous,
                ...(turnPlanAdmitted ? { stage: undefined, code: undefined } : turnPlanFailureTelemetry(outcome)),
                requestCount: (previous.requestCount ?? 0) + 1,
                issueCodes: [...(previous.issueCodes ?? []), ...outcome.issueCodes],
                unknownIssueCount: (previous.unknownIssueCount ?? 0) + outcome.unrecognizedIssueCount,
              });
            },
          }), isCurrentTurn).catch(closeTurnPlanSpanOnFailure);
          // The turn-plan audit used to run here: a second LLM opinion on the
          // plan, awaited before the scene planner could start. Measured on
          // "Concave mirror, f = 15 cm, object at 20 cm" it cost 8.9s of a 37s
          // planning phase, on the critical path of every question, and
          // `selectBestAvailableTurnPlan` already fell back to the primary plan
          // whenever it timed out — so the lesson had to be correct without it
          // regardless. Taken off the live path on the owner's call (4 Sep
          // 2026) to cut time-to-first-word.
          //
          // This trades away one verification pass. What still guards the
          // numbers: `validateTurnPlanV3` (which catches a derived value
          // disagreeing with its own arithmetic), the independent
          // ProblemIR/solver authority below, and `verifyTurnPlanAgainstSolver`.
          // `auditTurnPlanV3` itself is untouched in tutor-core and keeps its
          // gate, so restoring it here is a one-line change.
          turnPlanMs = Date.now() - turnPlanStartedAt;
          turnPlanAccepted = plannedTurn !== null;
          diagramSubject = plannedTurn?.subject ?? subjectFromRejectedTurnPlanOutcomes(turnPlanOutcomes);
          // Rejected-plan consensus is metadata; strict was measured on accepted plans.
          diagramStrategySubject = plannedTurn ? diagramSubject : "other";
          plannedSubject = plannedTurn?.subject;
          page.failureTelemetry = {
            subject: diagramSubject,
            requestCount: page.failureTelemetry?.requestCount,
            issueCodes: page.failureTelemetry?.issueCodes,
            unknownIssueCount: page.failureTelemetry?.unknownIssueCount,
            ...(!plannedTurn ? { stage: page.failureTelemetry?.stage ?? "turn_plan", code: page.failureTelemetry?.code ?? "turn_plan_rejected" } as const : {}),
          };
          tel.meta({ diagram_subject: diagramSubject });
          turnPlanSpan.end({ ok: plannedTurn !== null, latency_ms: turnPlanMs });
          turnPlan = selectBestAvailableTurnPlan(
            undefined,
            plannedTurn?.turnPlan,
            createFallbackTurnPlanV3(question),
            plannedTurn?.peerTurnPlans,
          );
          if (plannedTurn && turnPlanNeedsNumericAuthority(question, turnPlan)) {
            const remainingAuthorityMs = Math.max(1_000, SCENE_PLANNER_DEADLINE_MS - (Date.now() - plannerStartedAt));
            problemAuthorityPromise = traceProblemAuthority(planAndSolveProblemV1(question, turnPlan, {
              proxyUrl: plannerUrl,
              sessionId: sessionId ?? undefined,
              traceId: turnTraceId ?? undefined,
              signal: abortController.signal,
              timeoutMs: Math.min(PROBLEM_AUTHORITY_DEADLINE_MS, remainingAuthorityMs),
              fastMode: fastModeRef.current,
            }));
          } else if (plannedTurn) {
            tel.mark("planner-numeric-authority-not-needed", { reason: "no_unstated_numeric_results" });
          }
          const evaluatedVisualNeed = await awaitCurrentTurn(visualNeedPromise, isCurrentTurn);
          turnPlan = {
            ...turnPlan,
            visualRequirement: resolveVisualRequirement(
              turnPlan.visualRequirement,
              evaluatedVisualNeed,
              questionRequiresVisual(question),
              inferSceneCapabilities(question, { turnPlan }).hasSourceProgram === true,
            ),
          };
          tutorDebug("planner", "visual need decision", {
            evaluated: evaluatedVisualNeed,
            effective: turnPlan.visualRequirement,
          });
          startDiagramExamplePicker(turnPlan);
          // Every turn that wants a figure asks now, while the scene plans.
          // Measured 27 Oct 2026 in the lab: asked only at the text only
          // point, a failed physics figure added 14 to 16 s before teaching;
          // started here, the picture is ready while the scene still plans
          // (10 to 40 s). A verified figure that wins aborts the request, and
          // a finished one is cached for the next student on that topic. The
          // chemistry lane draws deterministically, so it is left out.
          if (!earlyChemistryLane && turnPlan.visualRequirement !== "none") {
            startReferencePicture(true);
          }
        }

        // ProblemIR still decides family inference, the deterministic figure
        // and selection, so the live exact path routes circuit/river families
        // from problem structure, not the English catalog. What changed is that
        // the LLM scene planner no longer waits for it: while ProblemIR runs,
        // candidates are generated from the turn plan alone and kept only when
        // the final facts would have issued the identical request against the
        // identical plan (planningOverlap.ts). Production turns spent 55 to 61s
        // in this block with the two stages in series.
        type SceneGate = ProductionSceneGate & {
          diagramStrategy: ReturnType<typeof liveDiagramStrategyDecision>;
          request: ProductionSceneGate["request"] & { diagramExampleIds?: string[] };
        };
        let validationCallIndex = 0;
        const blockFlowEligible = blockFlowEligibleTurn({
          enabled: OTHER_SUBJECT_BLOCK_FLOW_ENABLED, plannedSubject,
          codeLesson: Boolean(codeLesson), dsa: dsaClassification.isDsa,
        });
        const validateCandidateAgainstPlan = (
          candidate: Record<string, unknown>, authoritativePlan: TurnPlanV3,
          problemIR: ProblemAuthorityV1Response["problemIR"] | null,
          context: "search" | "revalidate" | "recovery" = "search",
        ): SceneCandidateValidation<ValidatedSceneCandidate> =>
          measureSceneCandidateValidation(tel, { validationCallIndex: ++validationCallIndex, context }, () =>
            validateProductionSceneCandidate({ candidate, question, turnPlan: authoritativePlan, problemIR, yieldPolicy: context === "recovery" ? "off" : billed.diagramYieldPolicy, curveLabels: context !== "recovery" && billed.diagramCurveLabels === true, blockFlowEligible }));
        const deriveSceneGate = (
          planningTurnPlan: TurnPlanV3, authority: ProblemAuthorityV1Response | null,
        ): SceneGate => {
          const gate = deriveProductionSceneGate({
            question, turnPlan: planningTurnPlan, problemIR: authority?.problemIR ?? null,
            conversationContext: recentConversation, blockFlowEligible,
          });
          const diagramStrategy = liveDiagramStrategyDecision({
            assignedStrategy: billed.diagramStrategy, subject: diagramStrategySubject,
            strictSubjects: billed.diagramStrictSubjects, opticsArchetypeInStrict: billed.opticsArchetypeInStrict, chemistryLane: gate.chemistryLane,
            codeLesson: Boolean(codeLesson), dsa: dsaClassification.isDsa, doubt: false,
          });
          const pickedIds = diagramStrategy.usePickedExamples && diagramExamplePickerSettled ? diagramExampleIds : [];
          return {
            ...gate, diagramStrategy,
            request: { ...gate.request, ...(pickedIds.length > 0 ? { diagramExampleIds: pickedIds } : {}) },
          };
        };
        // Shared with a doubt that draws its own figure (`lib/turn/doubtFigurePlan`).
        const applyDeterministicSourceAuthority = (sourcePlan: TurnPlanV3, authority: ProblemAuthorityV1Response | null): TurnPlanV3 =>
          applySharedSourceAuthority(question, sourcePlan, authority);
        // Also run when the turn has no numeric ProblemIR request. The overlap
        // callback repeats this on final IR before deriving any final gate.
        turnPlan = applyDeterministicSourceAuthority(turnPlan, null);
        if (!problemAuthorityPromise) prepareOriginalOpening(turnPlan);
        let usedVerifiedRecovery = false;
        // One bounded join for numeric and nonnumeric plans, before either
        // speculative or final scene requests capture their example IDs.
        const shouldWaitForDiagramExamples = diagramStrategyDecision.usePickedExamples && turnPlan.visualRequirement !== "none" && recoveredScene === null;
        if (shouldWaitForDiagramExamples && !diagramExamplePickerSettled) diagramExamplePickerWaitStartedAt = Date.now();
        const pickerWaitMs = await awaitCurrentTurn(awaitLiveDiagramExamplePicker(
          diagramExamplePickerPromise,
          shouldWaitForDiagramExamples,
        ), isCurrentTurn);
        if (pickerWaitMs > 0) tel.meta({ diagram_example_picker_critical_path_ms: pickerWaitMs });
        // An eligible lesson whose plan states no process may have one restated.
        if (turnPlan) {
          const restated = await withRestatedProcess({
            question, turnPlan, eligible: blockFlowEligible,
            options: {
              proxyUrl: plannerUrl, timeoutMs: BLOCK_FLOW_REVIEW_TIMEOUT_MS, signal: abortController.signal,
              fastMode: fastModeRef.current, traceId: turnTraceId ?? undefined, sessionId: sessionId ?? undefined,
            },
          });
          if (restated.asked) tel.mark("block-flow-process-restated", { restated: restated.restated !== null });
          turnPlan = restated.turnPlan;
        }
        const planning = await runScenePlanningOverlap<
          ProblemAuthorityV1Response,
          SceneGate,
          NonNullable<ReturnType<typeof selectFastVerifiedRepresentation>>,
          ScenePlanWithRepairResult<ValidatedSceneCandidate>
        >({
          turnPlan,
          problemAuthority: problemAuthorityPromise,
          // A recovered scene is revalidated on the final facts, never planned.
          speculationAllowed: recoveredScene === null,
          plannerStartedAt,
          deadlineMs: SCENE_PLANNER_DEADLINE_MS,
          signal: abortController.signal,
          guard: (operation) => awaitCurrentTurn(operation, isCurrentTurn),
          telemetry: tel,
          parentSpan: "planner",
          selectionOrder: (gate) => gate.diagramStrategy.selectionOrder,
          deriveGate: deriveSceneGate,
          applyAuthority: (planToReconcile, authority) => {
            const { turnPlan: reconciledPlan, authority: refreshedAuthority } =
              reconcilePlanWithAuthority(question, planToReconcile, authority, undefined, { keepDisagreement: billed.solverDisagreementStops === true });
            const authorityAudit = refreshedAuthority.audit;
            if (authorityAudit.status !== "contradiction") prepareOriginalOpening(reconciledPlan);
            tutorDebug("planner", "solver authority audit", {
              status: authorityAudit.status,
              issue_codes: authorityAudit.issues.map((issue) => issue.code),
              binding_count: authorityAudit.bindings.length,
              elapsed_ms: authority.elapsedMs,
            });
            return {
              turnPlan: reconciledPlan,
              authority: refreshedAuthority,
            };
          },
          fastFigureBlocked: (authority) => authority?.audit.status === "contradiction",
          recover: (gate, planningTurnPlan, authority) => {
            const recovery = recoveredScene;
            if (!gate.shouldPlanExactScene || !recovery) return null;
            const validation = validateCandidateAgainstPlan(
              recovery.document as unknown as Record<string, unknown>,
              planningTurnPlan,
              authority?.problemIR ?? null,
              "recovery",
            );
            if (!validation.valid) {
              tutorDebug("planner", "verified scene recovery rejected by current engine", {
                source: recovery.source,
                error_codes: validation.errors.map((error) => error.code),
              });
              forgetVerifiedScene(question, { boardId: sessionId });
              recoveredScene = null;
              return null;
            }
            const response = {
              document: recovery.document as unknown as Record<string, unknown>,
              rawContent: JSON.stringify(recovery.document),
              phase: "plan" as const,
              lane: "primary" as const,
              elapsedMs: 0,
              strategy: `verified_scene_recovery:${recovery.source}`,
            };
            usedVerifiedRecovery = true;
            tutorDebug("planner", "verified scene recovery accepted", {
              source: recovery.source,
              primitive_count: validation.value?.report.stats.primitiveCount ?? 0,
            });
            return {
              response,
              validation,
              repaired: false,
              candidates: [{
                candidateId: "verified-recovery-1",
                response,
                validation,
                score: validation.qualityScore ?? 0,
                selected: true,
              }],
            };
          },
          ...(billed.scientificStyle !== undefined && !doubt && !resume && !isPhotoQuestion(question) ? {
            selectNative: (planningTurnPlan: TurnPlanV3, authority: ProblemAuthorityV1Response | null) =>
              selectProductionNativeSourceRepresentation(question, planningTurnPlan, authority?.problemIR ?? null),
          } : {}),
          selectFast: (planningTurnPlan, authority, gate, phase) => measureSceneSelection(tel, "fast", () => selectFastFigure({
            question,
            turnPlan: planningTurnPlan,
            authority,
            families: gate.sceneCapabilities.families,
          }), undefined, phase),
          planScene: (gate, planningTurnPlan, run) => {
            const { diagramExampleIds: pickedIds = [], ...plannerRequest } = gate.request;
            return planSceneDocumentWithRepair(
              question,
              (candidate) => validateCandidateAgainstPlan(candidate, planningTurnPlan, run.getAuthority()?.problemIR ?? null),
              {
                proxyUrl: scenePlannerUrlWithExampleIds(plannerUrl, pickedIds, diagramSubject),
                sessionId: sessionId ?? undefined,
                traceId: turnTraceId ?? undefined,
                signal: run.signal,
                timeoutMs: run.timeoutMs,
                preserveRequiredGeometry: billed.diagramYieldPolicy === "verified_parts",
                holdValidationUntil: run.holdValidationUntil,
                maxConcurrentRequests: run.maxConcurrentRequests,
                requestBudget: run.requestBudget,
                waitForRequiredScenePeers: waitForRequiredScenePeers(planningTurnPlan.visualRequirement),
                fastMode: fastModeRef.current,
                onRequestOutcome: outcome => {
                  if (outcome.abortReason) {
                    tel.mark("planner-request-aborted", {
                      planner: "scene", phase: outcome.phase, lane: outcome.lane,
                      abort_reason: outcome.abortReason, elapsed_ms: outcome.elapsedMs, planner_request_id: outcome.requestId,
                    });
                  }
                  // A lane stopped because a peer won, or because the turn ended, is not a failure.
                  if (outcome.abortReason === "superseded" || outcome.abortReason === "turn_cancelled") return;
                  sceneRequestFailure = sceneRequestFailureTelemetry({
                    httpStatus: outcome.httpStatus, bodyParsed: outcome.bodyParsed,
                    errorPresent: outcome.error !== null, declined: Boolean(outcome.declineReason),
                    timedOut: outcome.abortReason === "deadline" || outcome.elapsedMs >= run.timeoutMs,
                  }) ?? sceneRequestFailure;
                },
                ...plannerRequest,
              },
            ).catch(() => null);
          },
          revalidate: (sceneResult, authoritativeTurnPlan, authority) => revalidateScenePlanWithRepairResult(
            sceneResult,
            (candidate) => validateCandidateAgainstPlan(candidate, authoritativeTurnPlan, authority?.problemIR ?? null, "revalidate"),
          ),
        });
        turnPlan = planning.turnPlan;
        problemAuthority = planning.authority;
        const { sceneCapabilities, shouldPlanExactScene, shouldAttemptLlmScene } = planning.gate;
        // lesson-figures-families:begin
        lessonSceneFamilies = sceneCapabilities.families;
        // lesson-figures-families:end
        // A family cue can claim a maths or physics stem; the plan's subject still names the lesson.
        if (planning.gate.chemistryLane && (page.failureTelemetry?.subject ?? "other") === "other") {
          page.failureTelemetry = { ...page.failureTelemetry, subject: "chemistry" };
        }
        diagramStrategyDecision = planning.gate.diagramStrategy;
        tel.meta({ diagram_strategy: diagramStrategyDecision.strategy });
        const skippedExactForMissingCapability = shouldPlanExactScene && !shouldAttemptLlmScene;
        const fastRepresentation = planning.fast;
        if (fastRepresentation) {
          tel.mark("planner-deterministic-ready", {
            representation_tier: fastRepresentation.tier,
            family: fastRepresentation.family,
            primitive_count: fastRepresentation.renderScene.primitives.length,
          });
        }
        // A block diagram stands only after the semantic process review.
        const { result, review: blockFlowReview } = await reviewBlockFlowScene(planning.scene, {
          question, turnPlan,
          options: {
            proxyUrl: plannerUrl, timeoutMs: BLOCK_FLOW_REVIEW_TIMEOUT_MS, signal: abortController.signal,
            fastMode: fastModeRef.current, traceId: turnTraceId ?? undefined, sessionId: sessionId ?? undefined,
          },
        });
        if (blockFlowReview) tel.mark("block-flow-review", { verdict: blockFlowReview.verdict });
        const solverAuthorityBlocked = problemAuthority?.audit.status === "contradiction";

        sceneV2Document = result?.response.document ?? null;
        sceneV2Report = result?.validation.value?.report ?? (shouldPlanExactScene ? {
          engineVersion: SCENE_ENGINE_VERSION,
          valid: false,
          issues: result?.validation.errors ?? [{
            code: "planner_unavailable",
            message: "Semantic planner did not return a valid scene within the budget",
            severity: "fatal" as const,
          }],
          stats: { entityCount: 0, constructionCount: 0, primitiveCount: 0, assertionCount: 0 },
        } : {
          engineVersion: SCENE_ENGINE_VERSION,
          valid: true,
          issues: [],
          stats: { entityCount: 0, constructionCount: 0, primitiveCount: 0, assertionCount: 0 },
        });
        sceneV2Repaired = result?.repaired ?? false;

        const value = !solverAuthorityBlocked && result?.validation.valid
          ? result.validation.value
          : undefined;
        const exactIssueCodes = Array.from(new Set(
          result?.candidates.flatMap((candidate) =>
            candidate.validation.errors
              .filter((issue) => issue.severity === "fatal")
              .map((issue) => issue.code),
          ) ?? sceneV2Report.issues
            .filter((issue) => issue.severity === "fatal")
            .map((issue) => issue.code),
        ));
        if (solverAuthorityBlocked) {
          exactDegradation = {
            attemptedTier: "exact_verified",
            reason: "solver_contradiction",
            issueCodes: problemAuthority?.audit.issues.map((issue) => issue.code) ?? [],
            candidateCount: 0,
          };
        } else if (
          shouldPlanExactScene &&
          !fastRepresentation &&
          (!value || value.document.visualDecision.mode !== "scene")
        ) {
          const missingCapability = skippedExactForMissingCapability ||
            value?.document.visualDecision.mode === "text_only" ||
            exactIssueCodes.some((code) => /unsupported_operator|missing_capability/.test(code));
          exactDegradation = {
            attemptedTier: "exact_verified",
            reason: !result
              ? skippedExactForMissingCapability ? "missing_capability" : "planner_unavailable"
              : missingCapability ? "missing_capability" : "candidate_invalid",
            issueCodes: exactIssueCodes,
            candidateCount: result?.candidates.length ?? 0,
          };
        }
        const selectionTurnPlan = turnPlan;
        const sceneSelection = measureSceneSelection(tel, "final", () => selectProductionScene({
          question, turnPlan: selectionTurnPlan, problemIR: problemAuthority?.problemIR ?? null, sceneCapabilities, blockFlowEligible,
          candidateValidation: result?.validation, fastRepresentation,
          exactFigureSource: planning.figureSource === "verified_recovery" ? "verified_recovery" : "planner",
          solverAuthorityBlocked, requiredRetryEnabled: REQUIRED_DIAGRAM_RETRY_ENABLED,
          completionEnabled: process.env.NEXT_PUBLIC_SCENE_COMPLETION_BY_CONSTRUCTION === "1",
          solverAuthority: problemAuthority ? { problemIR: problemAuthority.problemIR, solverResult: problemAuthority.solverResult } : null,
          policy: {
            preferPlanner: diagramStrategyDecision.strategy === "strict",
            admitOwningOpticsArchetype: strictAdmitsOwningOpticsArchetype(diagramStrategyDecision),
            admitVerifiedEngineFallback: diagramStrategyDecision.strategy === "strict",
            admitNamedApparatusWithoutAcceptedPlan: !turnPlanAccepted,
            // The strategy reads only an accepted plan's subject; a chemistry
            // consensus from rejected plans still refuses planner figures.
            allowedFigureSources: FIGURE_SOURCES.filter((source) => (diagramStrategyAllowsFigureSource(diagramStrategyDecision, source) &&
              !chemistryRefusesPlannerFigure(diagramSubject, source)) ||
              (source === "native_source" && billed.scientificStyle !== undefined && !chemistryRefusesPlannerFigure(diagramSubject, source))),
          },
        }));
        const selected = withScientificStyleNativeRepresentation(sceneSelection.representation, billed.scientificStyle);
        const attempted = sceneSelection.attemptedRepresentation;
        if (!selected && !page.failureTelemetry?.code) {
          const failure = solverAuthorityBlocked ? { stage: "solver", code: "solver_contradiction" } as const
            : sceneSelection.droppedCandidate?.code === "picture_demand_unmet" ? { stage: "validation", code: "scene_relevance_rejected" } as const
            : attempted && !sceneSelection.sourceAllowed ? { stage: "scene_planner", code: "fallback_suppressed" } as const
              : value?.document.visualDecision.mode === "text_only" ? { stage: "scene_planner", code: "planner_declined" } as const
                : result && !result.validation.valid ? { stage: "validation", code: "candidate_invalid" } as const
                  // The chemistry lane never runs the planner: a family figure
                  // refused downstream, or no family that draws the topic.
                  : !result && planning.gate.chemistryLane && !sceneRequestFailure && sceneSelection.visualStatus === "retry_required"
                    ? attempted ? { stage: "validation", code: "candidate_invalid" } as const
                      : { stage: "scene_planner", code: "missing_capability" } as const
                    : sceneRequestFailure;
          if (failure) page.failureTelemetry = { ...page.failureTelemetry, subject: page.failureTelemetry?.subject ?? "other", ...failure };
        }
        if (sceneSelection.reason === "the question asks for no figure") {
          tutorDebug("planner", "no figure asked for, skipping the fallback", { law_ids: turnPlan.lawIds });
        }
        if (sceneSelection.strictOpticsAdmission?.admitted) {
          tutorDebug("planner", "strict drew the owning optics archetype", { reason: sceneSelection.strictOpticsAdmission.reason });
        }
        if (attempted && !sceneSelection.sourceAllowed) {
          tutorDebug("planner", "strict strategy suppressed non-planner representation", {
            figure_source: attempted.figureSource, family: attempted.family ?? null,
          });
        }
        if (attempted && !sceneSelection.hasReadableInk) {
          tutorDebug("planner", "representation carries no readable label, teaching text only", {
            representation_tier: attempted.tier, reason: attempted.reason,
            primitive_count: attempted.renderScene.primitives.length,
          });
        }
        if (sceneSelection.saveFailure && attempted) {
          tutorDebug("planner", "representation would fail the lecture save, teaching text only", {
            representation_tier: attempted.tier, reason: sceneSelection.saveFailure,
          });
        }
        // A candidate that passed validation and still left the board names
        // why: saved as a degradation, shown on the admin fails page, and
        // reported to Sentry (console.warn is captured as a log).
        const droppedCandidate = sceneSelection.droppedCandidate;
        if (droppedCandidate) {
          tutorDebug("planner", "valid scene candidate not drawn", {
            code: droppedCandidate.code, reason: droppedCandidate.reason, replaced_by: droppedCandidate.replacedBy,
          });
        }
        // The lab runs the same step (settleSelectionDegradation), and
        // verify-valid-candidate-parity executes the lines between these markers.
        // settle-selection-degradation:begin
        const settledDegradation = settleSelectionDegradation({
          earlier: exactDegradation, selection: sceneSelection, candidateCount: result?.candidates.length ?? 0,
        });
        exactDegradation = settledDegradation.degradation ?? undefined;
        const reportedDrop = settledDegradation.reportedDrop;
        if (reportedDrop) {
          tel.mark("verified-scene-candidate-dropped", {
            code: reportedDrop.code,
            replaced_by: reportedDrop.replacedBy,
            diagram_strategy: diagramStrategyDecision.strategy,
            candidate_count: result?.candidates.length ?? 0,
          });
          console.warn("[diagram] a valid figure candidate was dropped at selection", {
            code: reportedDrop.code,
            replacedBy: reportedDrop.replacedBy,
            strategy: diagramStrategyDecision.strategy,
          });
        }
        // settle-selection-degradation:end
        sceneV2Document = selected?.sceneDocument ?? null;
        sceneV2RenderScene = selected?.renderScene ?? null;
        sceneV2Report = attempted?.validationReport ?? sceneV2Report;
        sceneVisualStatus = sceneSelection.visualStatus;
        representationTier = selected?.tier ?? null;
        representationNonMetric = selected?.nonMetric ?? false;
        representationReason = sceneSelection.selectionReason;
        representationFamily = selected?.family ?? null;
        figureSource = selected?.figureSource ?? "text_only";
        // Only admitted exact scenes enter recovery; the pure selector never writes the cache.
        if (selected?.tier === "exact_verified") {
          rememberVerifiedScene(question, selected.sceneDocument, turnPlan, { boardId: sessionId, subject: diagramSubject });
        }

        const selectedModelCandidate = result?.candidates.find((candidate) =>
          candidate.selected && candidate.validation.valid && representationTier === "exact_verified" &&
          sceneV2Document === candidate.validation.value?.document);
        sceneArtifacts = {
          schemaVersion: "scene-artifacts/v3",
          turnPlan,
          problemIR: problemAuthority?.problemIR ?? null,
          solverResult: problemAuthority?.solverResult ?? null,
          solverAuthority: problemAuthority?.audit ?? null,
          figureSource,
          diagramStrategy: diagramStrategyDecision.strategy,
          diagramSubject,
          representationTier: representationTier ?? undefined,
          nonMetric: representationTier ? representationNonMetric : undefined,
          candidates: result?.candidates.map((candidate) => {
            const report = candidate.validation.value?.report ?? {
              engineVersion: SCENE_ENGINE_VERSION,
              valid: false,
              issues: candidate.validation.errors,
              stats: {
                entityCount: Array.isArray(candidate.response.document.entities)
                  ? candidate.response.document.entities.length : 0,
                constructionCount: Array.isArray(candidate.response.document.constructions)
                  ? candidate.response.document.constructions.length : 0,
                primitiveCount: 0,
                assertionCount: Array.isArray(candidate.response.document.assertions)
                  ? candidate.response.document.assertions.length : 0,
              },
            } satisfies ValidationReport;
            return {
              candidateId: candidate.candidateId,
              strategy: candidate.response.strategy,
              phase: candidate.response.phase,
              accepted: candidate === selectedModelCandidate,
              sceneDocument: candidate.response.document as unknown as SceneDocument,
              validationReport: report,
              score: candidate.score,
              rejectionCodes: report.issues
                .filter((issue) => issue.severity === "fatal")
                .map((issue) => issue.code),
            };
          }) ?? [],
          selectedCandidateId: selectedModelCandidate?.candidateId ?? null,
          // completion-diagnostics:begin
          completion: sceneSelection.completion,
          // completion-diagnostics:end
          selectionReason: representationReason ?? (sceneVisualStatus === "validated"
            ? usedVerifiedRecovery ? "verified_scene_recovery" : "validated_scene"
            : sceneVisualStatus === "retry_required"
              ? "required_diagram_failed"
              : "text_only_fallback"),
          degradation: exactDegradation,
          diagramResultStatus:
            sceneVisualStatus === "validated"
              ? "ready"
              : sceneVisualStatus === "retry_required"
                ? "retry_required"
                : turnPlan?.visualRequirement === "none" ? "not_required" : "text_only",
          proofObligations: sceneV2Document && "assertions" in sceneV2Document && Array.isArray(sceneV2Document.assertions)
            ? sceneV2Document.assertions.map((assertion, index) => {
                const value = assertion as unknown as Record<string, unknown>;
                return {
                  id: typeof value.id === "string" ? value.id : `assertion-${index + 1}`,
                  predicate: typeof value.predicate === "string" ? value.predicate : "unknown",
                  inputs: Array.isArray(value.entities)
                    ? value.entities.filter((id): id is string => typeof id === "string") : [],
                  expected: value.expected,
                  severity: value.severity === "warning" ? "warning" as const : "fatal" as const,
                };
              })
            : [],
          budgets: {
            deadlineMs: SCENE_PLANNER_DEADLINE_MS,
            planMs: turnPlanMs,
            candidatesMs: Math.max(0, Date.now() - plannerStartedAt - turnPlanMs),
          },
        };
      }
      if (doubt) {
        turnPlan = inherited?.turnPlan ?? null;
      }
      // DIAGRAM_DOUBT_FIGURES, granted for this turn by begin-turn. Off, a
      // doubt plans nothing and answers on the figure already drawn.
      const doubtFiguresGranted = billed.doubtFigures === true;
      let doubtFigure: DoubtFigureDrawn | null = null;
      /** What a swap would stash, with the zone figure it was read against (null: empty). */
      let doubtZoneStash: { zone: import("@heytutor/drawing").VerifiedDiagram | null; stash: ZoneStash } | null = null;
      if (doubt && doubtFiguresGranted) {
        // doubt-figure-plan:begin
        const zoneFigure = doubtPage?.figureOnPage ? activeVerifiedDiagramRef.current : null;
        const codeBoard = Boolean(codeLessonControllerRef?.current?.getActivePlan());
        const zoneEntry = zoneFigure && zonePresentationRef.current?.live === zoneFigure ? zonePresentationRef.current : null;
        // No figure, and the doubt writes on the lesson's page: the zone is empty.
        const zoneEmpty = !zoneFigure && !codeBoard && Boolean(doubtPage?.continuesBoard);
        // A restored board kept no snapshot of its figure: the stash is read
        // from the stored turns, or none when they do not match the zone.
        const zoneStash: ZoneStash | null = page.zoneStash
          ?? (zoneFigure && zoneEntry ? { diagram: zoneFigure, presentation: zoneEntry.snapshot, turnId: page.figureTurnId ?? null } : null)
          ?? (zoneFigure && !codeBoard ? storedPageZoneStash(storedTurnsRef.current, zoneFigure) : null)
          ?? (zoneEmpty ? { ...EMPTY_ZONE_STASH } : null);
        const skip = doubtFigureNeedSkip({
          granted: doubtFiguresGranted,
          codeBoard,
          markedFigureIds: doubt.markedFigureIds ?? [],
          zoneFigure,
          zoneReturnable: zoneStash !== null,
          zoneEmpty,
          // Never draw over ink: a text only row may already reach the zone.
          zoneOccupied: zoneEmpty && zoneInkOccupied(boardLayoutRef.current),
          // Then the figure takes a fresh page, and the lesson's page comes back on its resume (lane 9).
          freshPage: true,
          // Only a resume brings the lesson's figure or page back: after a
          // finished lesson the doubt answers on the lesson's page.
          lessonResumable: hasPausedLesson(),
        });
        doubtZoneStash = zoneStash ? { zone: zoneFigure, stash: zoneStash } : null;
        const need = skip
          ? { decision: "point" as const, reason: skip }
          : await awaitCurrentTurn(requestDoubtFigureNeed({
              url: resolveApiUrl("/api/doubt-figure-need"),
              body: doubtFigureNeedInput({ lessonQuestion: doubt.lessonQuestion, doubtTitle: doubt.title, zoneFigure }),
              signal: abortController.signal,
              traceId: turnTraceId,
              sessionId,
            }), isCurrentTurn);
        tel.mark("doubt-figure-need", {
          decision: need.decision, skipped: skip !== null, reason: skip ?? undefined,
          zone: zoneFigure ? (isReferencePictureDiagram(zoneFigure) ? "picture" : "figure") : "empty",
        });
        if (need.decision === "new_figure") {
          // One spoken holding line while the figure plans, on the turn's
          // opening beat; planning goes on behind it.
          enqueueSegment(doubtFigureHoldingSegment(turnNarrationLanguage), turnGeneration);
          void segmentChainRef.current.then(() => {
            if (phaseRef.current === "speaking") setPhaseIfCurrent("planning");
          }, () => {});
          const doubtStartedAt = Date.now() - Math.max(0, performance.now() - askOrigin);
          const outcome = await awaitCurrentTurn(planDoubtFigure({
            keepSolverDisagreement: billed.solverDisagreementStops === true,
            lessonQuestion: doubt.lessonQuestion,
            doubtTitle: doubt.title,
            zoneFigure,
            deadlineAt: doubtStartedAt + DOUBT_FIGURE_BUDGET_MS,
            signal: abortController.signal,
            narrationLanguage: turnNarrationLanguage,
            planners: {
              planTurn: (composed, run) => planTurnV3(composed, {
                proxyUrl: plannerUrl,
                sessionId: sessionId ?? undefined,
                traceId: turnTraceId ?? undefined,
                signal: run.signal,
                timeoutMs: Math.min(TURN_PLAN_DEADLINE_MS, run.timeoutMs),
                fastMode: fastModeRef.current,
                onRequestOutcome: (outcome) => {
                  if (!outcome.abortReason) return;
                  tel.mark("planner-request-aborted", {
                    planner: "doubt_turn_plan", phase: outcome.phase, lane: outcome.lane, request_kind: outcome.requestKind,
                    abort_reason: outcome.abortReason, elapsed_ms: outcome.elapsedMs, planner_request_id: outcome.requestId,
                  });
                },
              }),
              planAuthority: (composed, run) => planAndSolveProblemV1(composed, null, {
                proxyUrl: plannerUrl,
                sessionId: sessionId ?? undefined,
                traceId: turnTraceId ?? undefined,
                signal: run.signal,
                timeoutMs: Math.min(PROBLEM_AUTHORITY_DEADLINE_MS, run.timeoutMs),
                fastMode: fastModeRef.current,
              }),
            },
          }), isCurrentTurn);
          tel.mark("doubt-figure-plan", outcome.status === "drawn"
            ? { status: "drawn", family: outcome.representation.family ?? null, tier: outcome.representation.tier, elapsed_ms: outcome.elapsedMs }
            : { status: "miss", reason: outcome.reason, elapsed_ms: outcome.elapsedMs });
          if (outcome.status === "drawn") doubtFigure = outcome;
        }
        // doubt-figure-plan:end
      }
      throwIfTurnCancelled();
      const plannerLatencyMs = Date.now() - plannerStartedAt;

      let activeDiagram: import("@heytutor/drawing").VerifiedDiagram | null;
      /** A resume brought the lesson's figure back from a doubt's zone stash. */
      let figureReturned = false;
      let diagramSource: "verified_scene" | "reference_picture" | "none";

      const presentation = sceneV2RenderScene && sceneV2Document && "visualDecision" in sceneV2Document
        ? buildVerifiedDiagramPresentation(
            sceneV2Document as SceneDocument,
            sceneV2RenderScene,
            {
              originalQuestion: question,
              narrationLanguage: turnNarrationLanguage,
              ...(turnPlan ? { turnPlan } : {}),
              ...(codeLesson ? { layout: "code_lesson" as const } : {}),
              ...(representationFamily ? { figureFamily: representationFamily } : {}),
            },
          )
        : null;
      // A code lesson's editor over the left of the board leaves a doubt no
      // notebook to write in, and its frames are conducted by a plan this turn
      // does not run: a doubt there teaches in speech and points at nothing.
      const codeLessonBoard = Boolean(doubt && codeLessonControllerRef?.current?.getActivePlan());
      const codeFigureVisible = Boolean(codeLessonBoard && doubtPage?.figureOnPage &&
        activeVerifiedDiagramRef.current && verifiedDiagramHasDrawableInk(activeVerifiedDiagramRef.current));
      // DIAGRAM_DOUBT_POINTING, granted for this turn by begin-turn.
      const doubtPointingGranted = billed.doubtPointing === true;
      const codeFrameIds = codeLessonBoard
        ? (codeLessonControllerRef?.current?.frames.getSet()?.frames.map((frame) => frame.id) ?? [])
        : [];
      const codePanelShowing =
        Boolean((doubt || resume) && codeLessonControllerRef?.current?.getActivePlan()) &&
        codeLessonControllerRef?.current?.getState().mode !== "hidden";
      if (doubt) {
        // The doubt answers on the figure already drawn on this page. On a
        // code board that is the frame on the board, and only with the flag.
        activeDiagram = doubtActiveFigure({
          granted: doubtPointingGranted,
          codeBoard: codeLessonBoard,
          codeFigureVisible,
          zoneFigure: activeVerifiedDiagramRef.current,
        });
        diagramSource = activeDiagram ? (isReferencePictureDiagram(activeDiagram) ? "reference_picture" : "verified_scene") : "none";
        if (doubtFigure) {
          // doubt-figure-swap:begin
          // The doubt drew its own figure. Stash the lesson's on the page
          // record first (a second doubt keeps the first stash), then clear
          // the zone and hand the new figure to the lesson's own intro.
          const drawn: DoubtFigureDrawn = doubtFigure;
          const wb = whiteboardRef.current;
          const zoneLive = activeVerifiedDiagramRef.current;
          const zoneEntry = zoneLive && zonePresentationRef.current?.live === zoneLive ? zonePresentationRef.current : null;
          // The plan's stash (an empty zone, a restored board) only for the zone it was read against.
          const stash: ZoneStash | null = page.zoneStash ?? (zoneLive && zoneEntry
            ? { diagram: zoneLive, presentation: zoneEntry.snapshot, turnId: page.figureTurnId ?? null, ...(page.lessonFigureId ? { figureId: page.lessonFigureId } : {}) }
            : doubtZoneStash && doubtZoneStash.zone === zoneLive ? doubtZoneStash.stash : null);
          const previousStash = page.zoneStash ?? null;
          page.zoneStash = stash;
          // An empty zone is checked again at the swap: never draw over ink.
          const inkFree = zoneLive !== null || !zoneInkOccupied(boardLayoutRef.current);
          // doubt-fresh-page:begin
          // The lesson's rows reach the empty zone: the figure takes a fresh
          // page. The lesson's page is held whole until its resume (lane 9).
          const turnsPage = !inkFree && stash !== null && stash.diagram === null &&
            Boolean(doubtPage?.continuesBoard) && isCurrentTurn();
          const freshPage = turnsPage && turnDoubtPage(wb, boardLayoutRef.current,
            captureNotesEpoch && narrationSinceEpochRef
              ? { capture: captureNotesEpoch, narration: narrationSinceEpochRef, turnStart: notesNarrationAtTurnStart }
              : null);
          if (freshPage) {
            page.turnedFreshPage = true;
            tel.mark("doubt-figure-page", { page: "fresh" });
          }
          // doubt-fresh-page:end
          const cleared = wb && stash && (inkFree || freshPage)
            ? await swapFigureIn(wb, boardLayoutRef.current, drawn.presentation.diagram, { shouldCancel: () => !isCurrentTurn() })
            : false;
          throwIfTurnCancelled();
          if (cleared) {
            activeDiagram = drawn.presentation.diagram;
            sceneV2IntroSegments = drawn.presentation.introSegments;
            diagramSource = "verified_scene";
            activeVerifiedDiagramRef.current = activeDiagram;
            setActiveVerifiedDiagram?.(activeDiagram);
            rememberZonePresentation(drawn.presentation, true);
            dropDiagramRects(boardLayoutRef.current);
            for (const anchor of activeDiagram.anchors) {
              registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
            }
            // Ink once its intro commits (enqueueVerifiedIntro), as a lesson's.
            page.figureDrawn = false;
            // Planned on composeDoubtFigureQuestion; the marker names the stashed lesson figure.
            page.turn.scene = doubtFigureTurnScene(doubtFigurePlannedScene(drawn), page.lessonQuestion, page.zoneStash?.turnId ?? null);
            // The figure's numbers came from this plan; the narration reads the same one.
            turnPlan = drawn.turnPlan;
          } else {
            page.zoneStash = previousStash;
            doubtFigure = null;
            tel.mark("doubt-figure-plan", { status: "miss", reason: "swap_refused" });
          }
          // doubt-figure-swap:end
        }
      } else if (resume) {
        // Keep the figure the lesson already committed. If the intro never
        // landed, rebuild it from the paused scene so the rest of the lecture
        // still has something to point at. A figure a plain Stop caught before
        // its first beat was planned, not drawn: it is drawn whole now.
        // doubt-figure-return:begin
        // A doubt's own figure stands in the zone: return the lesson's figure
        // whole, with the marks the student already saw, before reading it.
        // A doubt that drew on an empty zone stashed nothing: its figure is
        // cleared and the zone is empty again (`zoneEmptied`), as in replay.
        // doubt-fresh-page-return:begin
        // A doubt turned a fresh page (lane 9): the lesson's page comes back
        // whole first, its zone as the lesson left it. The doubt's figure
        // left with the doubt page, so no zone return follows and the
        // doubt's empty stash is not read. After a reload the restore held
        // the page the same way.
        const pageReturned = returnLessonPage(whiteboardRef.current, boardLayoutRef.current,
          captureNotesEpoch && narrationSinceEpochRef ? { capture: captureNotesEpoch, narration: narrationSinceEpochRef } : null);
        if (pageReturned) {
          activeVerifiedDiagramRef.current = null;
          setActiveVerifiedDiagram?.(null);
          zonePresentationRef.current = null;
          page.figureTurnId = null;
          page.lessonFigureId = null;
          page.figureDrawn = false;
        }
        const zoneStash = pageRecord?.boardId === sessionId && !pageReturned ? pageRecord.zoneStash ?? null : null;
        let zoneEmptied = pageReturned;
        // doubt-fresh-page-return:end
        if (zoneStash) {
          // The zone is about to be erased: nothing may point at the doubt's
          // figure from here. A cancelled return leaves the ref empty and the
          // stash on both records, so the next Continue returns it again.
          activeVerifiedDiagramRef.current = null;
          setActiveVerifiedDiagram?.(null);
          zonePresentationRef.current = null;
          const stashReturn = await returnZoneStash(whiteboardRef.current, boardLayoutRef.current, zoneStash, [pageRecord, page],
            { shouldCancel: () => !isCurrentTurn(), executeCommand: executeCommandWithCancel });
          throwIfTurnCancelled();
          const returned = stashReturn.diagram;
          zoneEmptied = !stashReturn.cancelled && zoneStash.diagram === null;
          activeVerifiedDiagramRef.current = returned;
          setActiveVerifiedDiagram?.(returned);
          dropDiagramRects(boardLayoutRef.current);
          if (returned && zoneStash.presentation) {
            for (const anchor of returned.anchors) {
              registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
            }
            zonePresentationRef.current = { live: returned, snapshot: zoneStash.presentation };
          } else {
            zonePresentationRef.current = null;
          }
          page.figureTurnId = returned ? zoneStash.turnId : null;
          page.lessonFigureId = returned && zoneStash.diagram ? zoneStash.figureId ?? null : null;
          page.figureDrawn = returned !== null;
          figureReturned = returned !== null;
        } else if (resume.returnsFigure && !pageReturned) {
          // After a reload there is no stash: the stored turn whose figure the
          // resume returns is redrawn with the marks earlier turns released.
          const back = resume.returnsFigure!;
          const source = back.turnId ? storedTurnsRef.current.find((turn) => turn.id === back.turnId) ?? null : null;
          // As above: the doubt's figure is about to leave the zone.
          activeVerifiedDiagramRef.current = null;
          setActiveVerifiedDiagram?.(null);
          const wb = whiteboardRef.current;
          const result = wb
            ? await returnFigureToZone(wb, boardLayoutRef.current,
                // The lesson's later figure it had moved to, not figure 1 (lesson figures).
                source ? storedLessonFigurePresentation(source, back.figureId ?? "figure_1") : { diagram: null, introSegments: [] },
                back.consumedIds, { shouldCancel: () => !isCurrentTurn(), executeCommand: executeCommandWithCancel })
            : { cancelled: false, diagram: null };
          throwIfTurnCancelled();
          const returned = result.cancelled ? null : result.diagram;
          // No stored source: the zone is empty again, as after a live empty return.
          zoneEmptied = !result.cancelled && back.turnId === null && billed.doubtFigures === true;
          activeVerifiedDiagramRef.current = returned;
          setActiveVerifiedDiagram?.(returned);
          dropDiagramRects(boardLayoutRef.current);
          for (const anchor of returned?.anchors ?? []) {
            registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
          }
          zonePresentationRef.current = null;
          page.figureTurnId = returned ? back.turnId : null;
          page.lessonFigureId = returned ? back.figureId ?? null : null;
          page.figureDrawn = returned !== null;
          figureReturned = returned !== null;
        }
        // doubt-figure-return:end
        activeDiagram = figureReturned || resume.figureDrawn || resume.codeLesson ? activeVerifiedDiagramRef.current : null;
        if (rebuildingCodeIntro) {
          activeDiagram = presentation && verifiedDiagramHasDrawableInk(presentation.diagram)
            ? presentation.diagram : null;
          sceneV2IntroSegments = activeDiagram ? presentation!.introSegments : null;
          activeVerifiedDiagramRef.current = activeDiagram;
          if (!activeDiagram) {
            setActiveVerifiedDiagram?.(null);
            dropDiagramRects(boardLayoutRef.current);
            dsaFrameSet = null;
            codeLessonControllerRef?.current?.frames.reset();
            fbdPhaseMarkedRef.current = false;
            fbdPhaseStartedRef.current = false;
          }
        }
        if (activeDiagram && !figureReturned && !resume.codeLesson && resume.remainingIntro?.length) {
          // Stop cut the figure off: Continue draws its missing beats first.
          sceneV2IntroSegments = [...resume.remainingIntro];
          resumeIntroRemainder = true;
        }
        // doubt-figure-restore:begin
        // A returned figure holds the zone. An emptied zone is the zone a text
        // only lesson left: a planned but undrawn lesson figure draws now.
        const zoneHeld = Boolean(zoneStash || resume.returnsFigure) && !zoneEmptied;
        if (!rebuildingCodeIntro && !activeDiagram && !zoneHeld &&
          resume.scene?.sceneDocument) {
          // doubt-figure-restore:end
          const restored = restoreVerifiedPresentationFromTurn({
            sceneDocument: resume.scene.sceneDocument,
            sceneArtifacts: resume.scene.sceneArtifacts,
            question: resume.lessonQuestion,
          }, turnNarrationLanguage);
          if (restored) {
            activeDiagram = restored.diagram;
            sceneV2IntroSegments = restored.introSegments;
            rememberZonePresentation(restored, billed.doubtFigures === true);
            activeVerifiedDiagramRef.current = activeDiagram;
            setActiveVerifiedDiagram?.(activeDiagram);
          }
        }
        diagramSource = activeDiagram ? (isReferencePictureDiagram(activeDiagram) ? "reference_picture" : "verified_scene") : "none";
      } else if (
        // Second line of defence: primitives that compile to no command leave
        // the same empty board as no primitives at all.
        presentation && verifiedDiagramHasDrawableInk(presentation.diagram)
      ) {
        activeDiagram = presentation.diagram;
        sceneV2IntroSegments = presentation.introSegments;
        diagramSource = "verified_scene";
        rememberZonePresentation(presentation, billed.doubtFigures === true);
        activeVerifiedDiagramRef.current = activeDiagram;
        // A code lesson writes the problem first. Holding the figure out of
        // React state keeps the label inspector off the board until the
        // delayed intro.
        if (!codeLesson) {
          setActiveVerifiedDiagram?.(activeDiagram);
        }
      } else {
        // Failed or unnecessary diagrams never expose partial geometry.
        activeDiagram = null;
        diagramSource = "none";
        activeVerifiedDiagramRef.current = null;
        setActiveVerifiedDiagram?.(null);
      }

      if (!doubt && (!resume || rebuildingCodeIntro) && diagramSource === "none" && sceneVisualStatus === "validated") {
        // Compilation can yield no executable board commands. Keep its scene
        // out of persistence and recovery, and retain a required visual failure.
        sceneVisualStatus = resolveSelectedVisualStatus(
          codeLesson ? "required" : turnPlan?.visualRequirement ?? "optional",
          false,
        );
        sceneV2Document = null;
        sceneV2RenderScene = null;
        sceneV2IntroSegments = null;
        if (codeLesson) {
          dsaFrameSet = null;
          codeLessonControllerRef?.current?.frames.reset();
        }
        representationTier = null;
        representationNonMetric = false;
        representationFamily = null;
        figureSource = "text_only";
        forgetVerifiedScene(question, { boardId: sessionId });
        if (sceneArtifacts) {
          sceneArtifacts = {
            ...sceneArtifacts,
            representationTier: undefined,
            nonMetric: undefined,
            figureSource,
            diagramResultStatus: sceneVisualStatus === "retry_required" ? "retry_required" : "text_only",
            selectionReason: "verified_presentation_has_no_drawable_ink",
          };
        }
      }

      if (!doubt && (!resume || rebuildingCodeIntro)) {
        // A doubt asked on this page reuses what the lesson was planned from,
        // and saves the lesson's part with this scene if it stops it.
        page.turnPlan = turnPlan;
        page.solverProjection = resume ? resume.solverProjection : problemAuthority?.projection ?? null;
        liveTurnSave().setResumeState(cancelRef, turnGeneration, lessonResumeState(page.solverProjection));
        if (referencePicturePending?.required && !referencePictureOutcome && sceneArtifacts) {
          sceneArtifacts = { ...sceneArtifacts, referencePictureOutcome: {
            attempted: true, status: "skipped", reason: "wait_in_progress",
            ms: Date.now() - referencePicturePending.startedAt,
            speculative: referencePicturePending.speculative, required: true,
          } };
        }
        page.turn.scene = {
          sceneDocument: sceneV2Document,
          sceneEngineVersion: SCENE_ENGINE_VERSION,
          validationReport: sceneV2Report,
          visualStatus: sceneVisualStatus,
          sceneArtifacts: codeLesson && sceneArtifacts ? { ...sceneArtifacts, codeLesson } : sceneArtifacts,
        };
        if (resume) page.turn.scene = resumeTurnScene(page.turn.scene, page.lessonQuestion);
      }

      // lesson-figures-plan:begin
      // A lesson's later figures (DIAGRAM_LESSON_FIGURES). A new lesson drops
      // the last lesson's; then, granted and only once figure 1 drew, each
      // view the plan named is drawn offline by the engine's fast selector
      // from this lesson's reconciled plan and authority. No LLM call.
      let laterFigures: ReturnType<typeof laterFigurePromptOf>[] = [];
      const lessonPage = page;
      const lessonFigureHooks = {
        // A doubt's own figure in the zone: never draw over it.
        mayAdvance: () => !lessonPage.zoneStash,
        onAdvanced: (view: PlannedLessonFigureView) => {
          rememberZonePresentation(view, billed.doubtFigures === true);
          lessonPage.lessonFigureId = view.id;
        },
      };
      if (!doubt && !resume) lessonFiguresRef?.current?.reset();
      if (
        lessonFiguresMayPlan({
          granted: billed.lessonFigures === true, doubt: Boolean(doubt), resume: Boolean(resume),
          codeLesson: Boolean(codeLesson), diagramSource,
        }) &&
        turnPlan && activeDiagram && sceneV2IntroSegments && lessonFiguresRef?.current
      ) {
        const firstFigure = { diagram: activeDiagram, introSegments: sceneV2IntroSegments };
        const lessonPlanned = planLessonFigures({
          lessonQuestion: question,
          turnPlan,
          authority: problemAuthority,
          families: lessonSceneFamilies,
          first: activeDiagram,
          narrationLanguage: turnNarrationLanguage,
          deadlineAt: plannerStartedAt + SCENE_PLANNER_DEADLINE_MS,
        });
        const views = lessonPlanned.figures.map((figure) => ({
          id: figure.ask.id,
          diagram: figure.presentation.diagram,
          introSegments: figure.presentation.introSegments,
          family: figure.representation.family ?? null,
        }));
        tel.mark("lesson-figures-planned", {
          figure_ids: views.map((view) => view.id).join(","),
          misses: lessonPlanned.misses.map((miss) => `${miss.id}:${miss.reason}`).join(","),
        });
        if (views.length > 0) {
          lessonFiguresRef.current.commit(firstFigure, views, lessonFigureHooks);
          laterFigures = views.map(laterFigurePromptOf);
          if (sceneArtifacts) sceneArtifacts = { ...sceneArtifacts, lessonFigures: lessonFiguresArtifact(lessonPlanned.figures) };
          if (page.turn.scene) page.turn.scene = { ...page.turn.scene, sceneArtifacts };
        }
      }
      // A resume goes on through the figures still ahead, from the one the
      // lesson reached, only when the zone shows exactly that figure.
      const lessonFigureResume = lessonFigureResumeSequence({
        granted: billed.lessonFigures === true, resume: Boolean(resume), codeLesson: Boolean(codeLesson),
        sequence: lessonFiguresRef?.current, zone: activeDiagram,
      });
      let laterFiguresOnBoard: string | null = null;
      if (lessonFigureResume) {
        lessonFigureResume.setHooks(lessonFigureHooks);
        laterFigures = lessonFigureResume.remainingViews().map(laterFigurePromptOf);
        laterFiguresOnBoard = lessonFigureStartCues(lessonFigureResume)[0] ?? null;
      }
      // lesson-figures-plan:end

      plannerSpan.end({
        source: diagramSource,
        latency_ms: plannerLatencyMs,
        scene_engine_version: SCENE_ENGINE_VERSION,
        visual_status: sceneVisualStatus,
        representation_tier: representationTier,
        figure_source: figureSource,
        diagram_strategy: diagramStrategyDecision.strategy,
        diagram_strategy_assigned: diagramStrategyDecision.assignedStrategy,
        non_metric: representationNonMetric,
        repaired: sceneV2Repaired,
        validation_issue_count: sceneV2Report?.issues.length ?? null,
        validation_fatal_count:
          sceneV2Report?.issues.filter((issue) => issue.severity === "fatal").length ?? null,
        primitive_count: sceneV2RenderScene?.primitives.length ?? null,
        degrade_reason: sceneV2RenderScene ? null : "no_verified_scene",
      });
      tel.mark("verified-scene-decision", {
        source: diagramSource,
        visual_status: sceneVisualStatus,
        repaired: sceneV2Repaired,
        diagram_strategy: diagramStrategyDecision.strategy,
        latency_ms: plannerLatencyMs,
        primitive_count: sceneV2RenderScene?.primitives.length ?? 0,
        issue_codes: sceneV2Report?.issues.map((issue) => issue.code) ?? [],
        representation_tier: representationTier,
        figure_source: figureSource,
        non_metric: representationNonMetric,
      });
      tel.meta({
        scene_engine_version: SCENE_ENGINE_VERSION,
        scene_visual_status: sceneVisualStatus,
        scene_validation_valid: sceneV2Report?.valid ?? null,
        scene_repaired: sceneV2Repaired,
        scene_representation_tier: representationTier,
        scene_figure_source: figureSource,
        scene_non_metric: representationNonMetric,
        solver_authority_status: problemAuthority?.audit.status ?? "unavailable",
      });

      if (problemAuthority?.audit.status === "contradiction") {
        abandonReferencePicture("solver_contradiction");
        markTurnExitReason(terminal, "solver_authority_contradiction");
        emitError({
          message: "The independent solution checks disagreed, so the tutor stopped before presenting an unverified answer. Retry the question.",
          question,
        });
        if (turnAbortRef.current === abortController) turnAbortRef.current = null;
        endThinking({ phase: "solver_authority_contradiction" });
        endWsConnect({ ok: false, reason: "solver_authority_contradiction" });
        tel.meta({
          total_duration_ms: tel.durationMs(),
          diagram_result_status: "retry_required",
          narration_started: false,
          solver_authority_issues: problemAuthority.audit.issues.map((issue) => issue.code),
        });
        if (turnTelemetryRef.current === tel) turnTelemetryRef.current = null;
        void tel.flush();
        finishLectureUi(turnGeneration);
        return;
      }

      if (sceneVisualStatus === "retry_required") {
        tel.mark("diagram-unverified-continue", {
          latency_ms: plannerLatencyMs,
          issue_codes: sceneV2Report?.issues.map((issue) => issue.code) ?? [],
        });
      }

      // The text only point: a turn that needed a figure and drew none may
      // show a stored reference picture instead. It is its own tier, never a
      // verified scene: figureSource and the result status stay text only, so
      // every engine metric still counts this turn as text only.
      // A doubt plans no scene by default, but its own picture outcome still
      // belongs to that doubt and keeps the page continuation through save.
      if (doubt && referencePictureAllowed && diagramSource === "none" && page.turn.scene) {
        sceneArtifacts = page.turn.scene.sceneArtifacts as typeof sceneArtifacts;
      }
      if (diagramSource !== "none") {
        abandonReferencePicture("verified_figure");
      } else if (
        referencePictureAllowed && !codeLesson && sceneArtifacts &&
        (doubt || (turnPlan && turnPlan.visualRequirement !== "none"))
      ) {
        const waitStartedAt = Date.now();
        if (!referencePicturePending) startReferencePicture(false);
        const pending = referencePicturePending!;
        // On the page before the wait: Stop saves the turn before this code can
        // run again, so only this tells a stop during the wait apart.
        page.turn.scene = page.turn.scene ? {
          ...page.turn.scene,
          sceneArtifacts: {
            ...sceneArtifacts,
            referencePictureOutcome: {
              attempted: true, status: "skipped", reason: "wait_in_progress",
              ms: Math.max(0, waitStartedAt - pending.startedAt), speculative: pending.speculative,
              ...(pending.required ? { required: true } : {}),
            } satisfies ReferencePictureOutcome,
          },
        } : page.turn.scene;
        // A turn replaced while it waits stops paying for its picture.
        const awaitWhileCurrent = <T,>(operation: Promise<T>): Promise<T> =>
          awaitCurrentTurn(operation, isCurrentTurn).catch((error: unknown) => {
            pending.controller.abort();
            tel.mark("reference-picture-wait-stopped", { wait_ms: Date.now() - waitStartedAt, speculative: pending.speculative });
            throw error;
          });
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const answer = await awaitWhileCurrent(Promise.race([
          pending.promise,
          new Promise<ReferencePictureResult>((resolve) => {
            deadline = setTimeout(() => resolve({ status: "unavailable", reason: "wait_deadline" }), REFERENCE_PICTURE_TEXT_ONLY_WAIT_MS);
          }),
        ]).finally(() => clearTimeout(deadline)));
        let picture: ReturnType<typeof buildReferencePicturePresentation> | null = null;
        let failure: { status: "declined" | "unavailable"; reason: string } | null =
          answer.status === "ready" ? null : { status: answer.status, reason: answer.reason };
        if (answer.status === "ready") {
          // Pixels before the commitment: a picture that cannot load is text.
          const left = Math.max(1_000, REFERENCE_PICTURE_TEXT_ONLY_WAIT_MS - (Date.now() - waitStartedAt));
          const loaded = await awaitWhileCurrent(
            preloadReferencePictureWithin(answer.picture.id, Math.min(left, REFERENCE_PICTURE_PRELOAD_TIMEOUT_MS), answer.picture),
          );
          if (!loaded) failure = { status: "unavailable", reason: "preload_failed" };
          else {
            try {
              picture = buildReferencePicturePresentation(answer.picture, {
                narrationLanguage: turnNarrationLanguage,
                partFocus: billed.referencePicturePartFocus === true,
              });
            } catch {
              failure = { status: "unavailable", reason: "presentation_failed" };
            }
          }
        } else if (answer.status === "unavailable" && answer.reason === "wait_deadline") {
          // Stop waiting, not searching: the request runs on (to the client's
          // own timeout) so the server stores and caches the topic for the
          // next ask. Every other exit aborts, which stops the server's work;
          // a Stop or a replaced turn aborts it through the turn's signal.
        } else {
          pending.controller.abort();
        }
        referencePictureOutcome = {
          attempted: true,
          status: picture ? "shown" : failure!.status,
          reason: picture ? null : failure!.reason,
          ms: Date.now() - pending.startedAt,
          speculative: pending.speculative,
          ...(pending.required || answer.required === true ? { required: true } : {}),
          ...(answer.status === "ready" && answer.cached ? { cached: true } : {}),
        };
        tel.mark("reference-picture", {
          status: referencePictureOutcome.status,
          reason: referencePictureOutcome.reason,
          ms: referencePictureOutcome.ms,
          wait_ms: Date.now() - waitStartedAt,
          speculative: pending.speculative,
          source: picture?.stored.source ?? null,
          label_count: picture?.stored.labels.length ?? 0,
        });
        if (picture) {
          referencePictureShown = picture.stored;
          activeDiagram = picture.diagram;
          sceneV2IntroSegments = picture.introSegments;
          diagramSource = "reference_picture";
          // reference-picture-zone:begin
          // A doubt may swap the picture out for its own figure: keep it as
          // presented so the resume can return it (DIAGRAM_DOUBT_FIGURES).
          rememberZonePresentation(picture, billed.doubtFigures === true);
          // reference-picture-zone:end
          activeVerifiedDiagramRef.current = activeDiagram;
          setActiveVerifiedDiagram?.(activeDiagram);
          if (doubt) {
            // Admission above requires an empty, unoccupied zone. The lesson
            // resumes that empty zone; replay reads the picture on this turn.
            page.zoneStash ??= { ...EMPTY_ZONE_STASH };
            page.figureDrawn = false;
            for (const anchor of activeDiagram.anchors) {
              registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
            }
          }
        }
      } else {
        // An early request this turn will not wait for (a code lesson, no
        // artifacts, or the requirement fell to none) stops paying now.
        abandonReferencePicture("not_waited");
      }
      if (referencePictureOutcome && sceneArtifacts && !resume) {
        sceneArtifacts = {
          ...sceneArtifacts,
          ...(referencePictureShown ? { referencePicture: referencePictureShown } : {}),
          referencePictureOutcome,
        };
        page.turn.scene = page.turn.scene ? { ...page.turn.scene, sceneArtifacts } : page.turn.scene;
        tel.meta({
          reference_picture_attempted: referencePictureOutcome.attempted,
          reference_picture_status: referencePictureOutcome.status,
          reference_picture_reason: referencePictureOutcome.reason,
          reference_picture_ms: referencePictureOutcome.ms,
          reference_picture_speculative: referencePictureOutcome.speculative,
          reference_picture_cached: referencePictureOutcome.cached === true,
        });
      }

      // The room a doubt or a resume is told about is counted by the same slot
      // finder that will place its rows, so it never promises a row the page
      // cannot hold.
      const pageRoom = doubt || resume
        ? workColumnRoom(boardLayoutRef.current, fbdPhaseStartedRef.current)
        : null;
      const revealedChars = codeLessonControllerRef?.current?.getState().revealedChars ?? {};
      // Explanation requests hide the editor even when this family drew no frames.
      const includeDsaCode = dsaLessonIncludesCode(explanationOnlyDsa);
      const revealedBlockIds = codeLesson ? fullyRevealedBlockIds(codeLesson, revealedChars) : [];
      const missingBlockIds = codeLesson && includeDsaCode
        ? codeLesson.sections
            .flatMap((section) => section.blocks.map((block) => block.id))
            .filter((id) => !revealedBlockIds.includes(id))
        : [];
      const framesAlreadyShown = resume
        ? Math.min(
            (codeLessonControllerRef?.current?.frames.currentIndex() ?? 0) +
              (resume.figureDrawn ? 1 : 0),
            dsaFrameSet?.frames.length ?? 0,
          )
        : 0;
      const narrationLanguage = turnNarrationLanguage;
      // What a doubt may point at: the ids of the figure in the zone, cut to
      // the frame's cells on a code board. Off unless the turn was granted
      // DIAGRAM_DOUBT_POINTING, and then the live filter is today's.
      const doubtPointingPolicy = doubt
        ? buildDoubtPointingPolicy({
            granted: doubtPointingGranted,
            figure: activeDiagram,
            codeBoard: codeLessonBoard,
            frameIds: codeFrameIds,
          })
        : null;
      const keptRingsAllowed = Boolean(doubtPointingPolicy?.enabled && !doubtPointingPolicy.codeBoard);
      const pagePromptInput = {
        boardRows: workColumnRows(boardLayoutRef.current),
        rowsLeftOnPage: pageRoom?.rowsLeft ?? 0,
        nextRowY: pageRoom?.nextRowY ?? null,
        diagramPromptAddon: activeDiagram?.promptAddon ?? null,
        codePanelShowing,
        codePanelText: codePanelShowing
          ? revealedCodeText(
              codeLessonControllerRef?.current?.getActivePlan() ?? null,
              revealedChars,
            )
          : null,
        turnPlan,
        familiarity: familiarityRef.current,
        fastMode: fastModeRef.current,
        teachingNote: teachingPrefsRef?.current.teachingNote ?? "",
        alwaysShowUnits: teachingPrefsRef?.current.alwaysShowUnits ?? false,
        alwaysStateLawFirst: teachingPrefsRef?.current.alwaysStateLawFirst ?? false,
        narrationLanguage,
      };
      const teachingPrompt = doubt
        ? buildDoubtTeachingPrompt({
            ...pagePromptInput,
            lessonQuestion: doubt.lessonQuestion,
            codeLessonBoard,
            codeFigureVisible,
            solverProjection: doubtFigure ? doubtFigure.authority?.projection ?? null : inherited?.solverProjection ?? null,
            doubtPointing: doubtPointingGranted,
            ...(doubtFigure || referencePictureShown ? { doubtFigureDrawn: true } : {}),
            figureIsPicture: activeDiagram?.id === "reference_picture",
            codeFrameCells: codeLessonBoard ? doubtCodeFrameCells(activeDiagram, codeFrameIds) : [],
          })
        : resume
          ? buildResumeTeachingPrompt({
              ...pagePromptInput,
              lessonQuestion: resume.lessonQuestion,
              reason: resume.reason,
              lessonBoardRows: resume.lessonBoardRows,
              interruptedStep: resume.interruptedStep,
              codeLessonBoard: Boolean(codeLesson),
              solverProjection: resume.solverProjection,
              codeLessonResumeNote: codeLesson
                ? codeLessonResumeNote(
                    {
                      missingBlockIds,
                      unshownFrameCount: Math.max(
                        (dsaFrameSet?.frames.length ?? 0) - framesAlreadyShown,
                        0,
                      ),
                    },
                    codeLesson,
                  )
                : null,
              codeLesson,
              codeLessonIncludeCode: includeDsaCode,
              codeLessonFrames: dsaFrameSet?.frames.map((frame) => ({
                id: frame.id,
                caption: frame.caption,
                narrationIntent: frame.narrationIntent,
              })),
              alreadyRevealedBlockIds: revealedBlockIds,
              framesAlreadyShown,
            })
        : buildTurnTeachingPrompt({
            question,
            diagramPromptAddon: activeDiagram?.promptAddon ?? null,
            // Only a committed figure that is the plan's example lets the
            // lesson name that example as the species on the board.
            figureExampleSpecies: activeDiagram ? figureExampleSpeciesOf(sceneV2Document) : null,
            turnPlan,
            solverProjection: problemAuthority?.projection ?? null,
            codeLesson,
            codeLessonIncludeCode: includeDsaCode,
            codeLessonTeachingPolicy: dsaTeachingPolicy.current ?? FALLBACK_DSA_TEACHING_POLICY,
            // The frames the board will actually show, so the narration is about
            // the figure in front of the student rather than the planner's hint.
            codeLessonFrames: dsaFrameSet?.frames.map((frame) => ({
              id: frame.id,
              caption: frame.caption,
              narrationIntent: frame.narrationIntent,
            })),
            ...(boardContext ? { codeLessonFacts: boardContext.facts } : {}),
            isDsa: dsaClassification.isDsa,
            familiarity: familiarityRef.current,
            fastMode: fastModeRef.current,
            teachingNote: teachingPrefsRef?.current.teachingNote ?? "",
            alwaysShowUnits: teachingPrefsRef?.current.alwaysShowUnits ?? false,
            alwaysStateLawFirst: teachingPrefsRef?.current.alwaysStateLawFirst ?? false,
            narrationLanguage,
            earlyOpeningAcknowledgement: earlyOpeningStarted,
            // lesson-figures-prompt: absent when no later figure drew (bytes unchanged).
            ...(laterFigures.length > 0 ? { laterFigures } : {}),
            ...(laterFiguresOnBoard ? { laterFiguresOnBoard } : {}),
          });
      const { givenSegments, lessonBudget, openingSegment } = teachingPrompt;
      tutorDebug("turn", "lesson budget", {
        scope: lessonBudget.scope,
        min_steps: lessonBudget.minSteps,
        max_steps: lessonBudget.maxSteps,
        board_pages: lessonBudget.boardPages,
        level: familiarityRef.current,
      });
      const turnSystemPrompt = teachingPrompt.systemPrompt;
      const turnContinuationPrompt = teachingPrompt.continuationPrompt;

      // Transition from planning back to thinking before the LLM stream starts.
      throwIfTurnCancelled();
      earlyOpeningWaitPhase = earlyOpeningStarted ? "thinking" : null;
      setPhaseIfCurrent("thinking");
      if (!isPausedRef.current) tts.unlockAudio?.();
      if (!earlyOpeningStarted && STREAM_SEGMENTS_LIVE && openingSegment?.narration.trim() && !isPausedRef.current) {
        tts.prefetchSegment?.(openingSegment.narration, {
          traceId: turnTraceId ?? undefined,
          sessionId: sessionId ?? undefined,
          voiceSettings: voiceSettingsForDelivery(openingSegment.delivery),
        });
        tel.mark("tts-opening-prefetched", { chars: openingSegment.narration.length });
      }

      // Commit the plan before narration so every later [TYPE] reveals a
      // pre-validated block. The panel stays hidden until the first TYPE.
      // A resume already committed this lesson; committing again would hide
      // the panel and rewind the walk-through.
      if (codeLesson && !resume) {
        codeLessonControllerRef?.current?.commit(codeLesson);
        // Commit after the plan: reset() clears the frames with the lesson.
        codeLessonControllerRef?.current?.frames.commit(dsaFrameSet);
      }

      const introSegments = activeDiagram && sceneV2IntroSegments
        ? sceneV2IntroSegments
        : [];
      if (activeDiagram || codeLesson) {
        // Code lessons write opening notes in the left column even before the
        // figure is on the board, so layout treats the right as reserved.
        fbdPhaseStartedRef.current = true;
      }
      // A doubt's figure has been on the page since the lesson registered it.
      // A resume that kept a drawn figure must not register those anchors again.
      if (activeDiagram && !codeLesson && !doubt && !figureReturned && !(resume && resume.figureDrawn)) {
        for (const anchor of activeDiagram.anchors) {
          registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
        }

        turnTelemetryRef.current?.mark("verified-scene-intro-queued", {
          diagram_id: activeDiagram.id,
          diagram_name: activeDiagram.name,
          diagram_source: diagramSource,
          planner_latency_ms: plannerLatencyMs,
          intro_segment_count: introSegments.length,
          command_count: activeDiagram.commands.length,
          commands: activeDiagram.commands.map((command) => ({
            type: command.type,
            params: command.params,
            ...(command.text ? { text: command.text } : {}),
          })),
        });

        // Keep a compact trace of the committed scene for visual diagnostics.
        const introCommands = introSegments.flatMap((segment) => segment.commands ?? []);
        const diagramDrawCount = introCommands.filter((command) =>
          command.type.startsWith("DRAW_"),
        ).length;
        const diagramLabelCount = introCommands.filter(
          (command) => command.type === "LABEL",
        ).length;
        tutorDebug("draw", "queued diagram intro segments", {
          diagram: activeDiagram.id,
          source: diagramSource,
          segment_count: introSegments.length,
          diagram_draw_commands: diagramDrawCount,
          diagram_labels: diagramLabelCount,
          planner_latency_ms: plannerLatencyMs,
        });
      }

      let resumeFailed = false;
      try {
        // Inside the try: enqueueVerifiedIntro validates the intro commands and
        // throws synchronously on an unexpected one. Outside, that rejection was
        // unhandled, so finishLectureUi never ran and the turn stayed "thinking"
        // on an empty board with later questions dropped until Escape.
        // The opening — problem notes, then (for physics) the figure reveal —
        // is held until the teaching model has actually produced its first step.
        //
        // It used to be enqueued here, the moment planning finished. On a
        // measured turn that meant the board spoke its four-second intro at
        // T+7s and then sat in silence until T+22s, because the teaching call
        // took 14.4s to return a first token. A finished-looking board with a
        // finished-looking timeline reads as "the lesson ended", and the
        // student stops watching. Waiting is fine before a lesson starts and
        // unacceptable once it has: the thinking overlay stays up for the whole
        // wait instead, and from the first spoken word the lesson runs straight
        // through.
        let notesEnqueued = false;
        let figureIntroEnqueued = false;
        const enqueueOpeningNotes = () => {
          if (notesEnqueued || !STREAM_SEGMENTS_LIVE) return;
          notesEnqueued = true;
          earlyOpeningWaitPhase = null;
          // First, before any row and before the figure: what this question is
          // and what we are about to do with it. A lesson that opens on
          // "Given... u equals twenty" has started in the middle of itself.
          if (openingSegment && !earlyOpeningStarted) {
            enqueueSegment(openingSegment, turnGeneration);
          }
          for (const segment of givenSegments) {
            enqueueSegment(segment, turnGeneration);
          }
        };
        const ensureFigureIntro = () => {
          if (figureIntroEnqueued || !STREAM_SEGMENTS_LIVE || !codeLesson) return;
          figureIntroEnqueued = true;
          if (!activeDiagram) return;
          activeVerifiedDiagramRef.current = activeDiagram;
          setActiveVerifiedDiagram?.(activeDiagram);
          for (const anchor of activeDiagram.anchors) {
            registerBoardAnchor(boardLayoutRef.current, anchorToTextRect(anchor));
          }
          turnTelemetryRef.current?.mark("verified-scene-intro-queued", {
            diagram_id: activeDiagram.id,
            diagram_name: activeDiagram.name,
            diagram_source: diagramSource,
            planner_latency_ms: plannerLatencyMs,
            intro_segment_count: introSegments.length,
            command_count: activeDiagram.commands.length,
            commands: activeDiagram.commands.map((command) => ({
              type: command.type,
              params: command.params,
              ...(command.text ? { text: command.text } : {}),
            })),
          });
          enqueueVerifiedIntro(introSegments, turnGeneration);
        };
        const enqueueLessonOpening = () => {
          // Same-gesture resume can expire during a long plan. Re-arm WebAudio
          // before the first spoken beat so the overlay is not replaced by a
          // silent dump.
          if (!isPausedRef.current && !figureIntroEnqueued) tts.unlockAudio?.();
          enqueueOpeningNotes();
          if (!codeLesson) {
            if (figureIntroEnqueued || !STREAM_SEGMENTS_LIVE) return;
            figureIntroEnqueued = true;
            enqueueVerifiedIntro(introSegments, turnGeneration, { remainder: resumeIntroRemainder });
          }
        };
        const segmentNeedsFigure = (segment: TutorSegment): boolean =>
          dsaSegmentNeedsFigure(segment, introSegments);

        // A resumed non-code lecture cannot become a speech-only turn: hold
        // its first words until a filtered, aligned WRITE really reaches the
        // queue. A missing pen is repaired before anything is spoken.
        const resumeInkGate = resume && !codeLesson && !codePanelShowing
          ? createResumeInkGate()
          : null;
        let resumeInkRetry = false;
        let resumeInkAttempts = 0;
        // Buffer one segment so unverified marker commands are removed before
        // they enter the speech and drawing queues.
        let bufferedSegment: TutorSegment | null = null;
        let usableTeachingStepReceived = false;
        let startupControlSegments: TutorSegment[] = [];
        // Startup telemetry, measured from the turn's first teaching request
        // so a hedge or a retry shows up as the wait the student actually had.
        let teachingRequestStartedAt: number | null = null;
        let teachingAttempt: TeachingAttemptKind = "primary";
        let teachingFirstTokenMarked = false;
        let teachingFirstStepMarked = false;
        const msSinceTeachingRequest = () =>
          teachingRequestStartedAt === null ? null : Math.round(performance.now() - teachingRequestStartedAt);
        // One conductor for the whole turn: block order and the placement of
        // frame advances have to carry across streamed segments, so this
        // cannot be recreated per flush.
        // With no walk-through there are no frames to point at, and a spoken
        // step then had nothing for the board to do at all: on an uncovered
        // pattern that was half the lesson with the pen standing still. A
        // single static figure is still a figure, so its own anchors are the
        // fallback the marker walks.
        const staticPointIds = dsaFrameSet
          ? []
          : (activeDiagram?.anchors ?? []).slice(0, 6).map((anchor) => anchor.id);
        const openingPointIds = dsaOpeningPointIds(givenSegments.length);
        const fallbackPointIds = dsaFrameSet
          ? openingPointIds
          : (openingPointIds.length > 0 ? openingPointIds : staticPointIds);
        const createTurnConductor = () => codeLesson
          ? createCodeLessonConductor(codeLesson, {
              includeCode: includeDsaCode,
              frameCount: dsaFrameSet?.frames.length ?? 0,
              frameIds: dsaFrameSet?.frames.map((frame) => frame.id) ?? [],
              frameFocusIds: dsaFrameSet?.frames.map((frame) => frame.focusEntityIds) ?? [],
              framePointIds: dsaFrameSet?.frames.map((frame) => frame.pointEntityIds) ?? [],
              ...(fallbackPointIds.length > 0 ? { fallbackPointIds } : {}),
              ...(resume
                ? {
                    alreadyRevealedBlockIds: revealedBlockIds,
                    framesAlreadyShown,
                  }
                : {}),
            })
          : null;
        let conductor = createTurnConductor();
        // A run of write-less FOCUS steps is spoken as one segment, as the
        // batch path does. Writing segments are never held, and nothing is
        // held before the lesson has started.
        let focusFold = createStreamedFocusFold(activeDiagram, { codeLesson: Boolean(codeLesson) });

        const queuePreparedSegments = (
          preparedSegments: TutorSegment[],
          prepared: { blockedCommandCount: number; droppedSegmentCount: number },
        ) => {
          // DSA turns own no handwriting: [TYPE] resolves to its committed
          // block in plan order, frame advances are inserted between blocks,
          // and everything except FOCUS/PAUSE narration ink is dropped.
          const resolved = conductor ? conductor.resolve(preparedSegments) : null;
          // A doubt conducts no code lesson, and beside the code panel it has
          // no notebook: `doubtSegment` keeps its words and only the ink it can
          // put on this page.
          const filtered = doubt
            ? preparedSegments.flatMap((segment) => {
                const kept = doubtSegment(segment, {
                  codePanelShowing,
                  boardRows: pagePromptInput.boardRows,
                  pointing: doubtPointingPolicy ?? undefined,
                });
                return kept ? [kept] : [];
              })
            : (resolved?.segments ?? preparedSegments);
          // A kept ring is drawn live only where the flag offered it: a
          // doubt on a figure board. Everywhere else `|keep` is removed before
          // it is drawn or saved.
          const outgoing = keptRingsAllowed ? filtered : filtered.map(segmentWithoutFocusKeep);
          const hasTeachingContent = outgoing.some((segment) => /[\p{L}\p{N}]/u.test(segment.narration));
          if (!usableTeachingStepReceived && !hasTeachingContent) startupControlSegments.push(...outgoing);
          const queuedSegments = !usableTeachingStepReceived && !hasTeachingContent
            ? []
            : [...startupControlSegments.splice(0), ...outgoing];
          if (hasTeachingContent) {
            if (!resumeInkGate) {
              usableTeachingStepReceived = true;
              enqueueOpeningNotes();
              if (!codeLesson) enqueueLessonOpening();
            }
          }
          if (codeLesson && queuedSegments.some(segmentNeedsFigure)) {
            ensureFigureIntro();
          }
          for (const seg of queuedSegments) {
            const readySegments = resumeInkGate
              ? resumeInkGate.offer(normalizeSegmentForAlignment(seg))
              : [seg];
            // Enqueue the figure before the first accepted writing segment,
            // never before an attempt that may still fail for lack of ink.
            if (resumeInkGate && readySegments.length > 0) enqueueLessonOpening();
            if (readySegments.some((segment) => /[\p{L}\p{N}]/u.test(segment.narration))) usableTeachingStepReceived = true;
            for (const ready of readySegments) {
              enqueueSegment(ready, turnGeneration);
            }
          }
          if (
            prepared.blockedCommandCount > 0 ||
            prepared.droppedSegmentCount > 0 ||
            (resolved && (resolved.blockedCommandCount > 0 || resolved.unknownBlockIds.length > 0))
          ) {
            tutorDebug("draw", "live segment filtered by mini-buffer", {
              blocked_commands: prepared.blockedCommandCount,
              dropped_segments: prepared.droppedSegmentCount,
              code_lesson_blocked: resolved?.blockedCommandCount ?? 0,
              unknown_block_ids: resolved?.unknownBlockIds ?? [],
            });
          }
          if (usableTeachingStepReceived && !teachingFirstStepMarked) {
            teachingFirstStepMarked = true;
            tel.mark("teaching-first-step", { ms_since_request: msSinceTeachingRequest(), attempt: teachingAttempt });
          }
        };

        // lesson-figures-prepare:begin
        // Preparation runs ahead of playback: a sentence after [FOCUS:figure_2]
        // is checked against figure 2 here, long before the executor draws it.
        const lessonFigurePrep = !doubt && !resume && !codeLesson && lessonFiguresRef?.current?.active()
          ? lessonFiguresRef.current
          : lessonFigureResume;
        const lessonFigureStart = lessonFigureStartCues(lessonFigurePrep);
        const lessonFigureCues: string[] = [...lessonFigureStart];
        const flushBufferedSegment = () => {
          if (!bufferedSegment) return;
          // A resumed lecture must not queue its opening figure until a
          // spoken-and-written step passes the ink gate. Otherwise an intro
          // can keep drawing after a no-ink resume reports failure.
          const prepared = prepareLessonFigureSegments([bufferedSegment], activeDiagram, lessonFigurePrep, lessonFigureCues);
          // lesson-figures-prepare:end
          const ready = focusFold.take(prepared.segments, { lessonStarted: usableTeachingStepReceived });
          queuePreparedSegments(ready, prepared);
          bufferedSegment = null;
        };

        // The response has ended: queue the pointing run still held.
        const flushFocusFold = () => {
          const held = focusFold.finish();
          if (held.length > 0) queuePreparedSegments(held, { blockedCommandCount: 0, droppedSegmentCount: 0 });
        };

        let markup = codeLesson ? null : new LectureMarkupBuffer();
        let parser = new IncrementalTagParser({
          preserveStepSpeech: !codeLesson,
          onSegmentReady: (segment) => {
            if (STREAM_SEGMENTS_LIVE) {
              // A tag glued straight after another tag joins the sentence
              // before it instead of running in silence after it.
              if (foldGluedSegment(bufferedSegment, segment, { codeLesson: Boolean(codeLesson) })) {
                return;
              }
              // Flush the previously buffered segment, then buffer this one.
              flushBufferedSegment();
              bufferedSegment = segment;
            } else {
              tutorDebug("parser", "segment ready from stream", {
                narration_preview: segment.narration.slice(0, 80),
                command_type: segment.command?.type ?? null,
                deferred: true,
              });
            }
          },
        });

        tutorDebug("turn", "LLM stream starting");

        let fullResponse = "";
        let lastStreamStats: Awaited<ReturnType<typeof streamLLMResponse>>["streamStats"];
        let traceId: string | null = null;
        let continueCount = 0;
        let previousChunk = "";
        let reasoningOnlyRetry = false;
        // Set only when the retry follows the turn's first request. The server
        // moves it off the Fast router that just stalled.
        let startupRetryReason: TeachingStartupRetryReason | undefined;
        let stepBoundaryTail = "";
        // Beats the lesson still owed when the previous chunk ended.
        let beatsLeftBefore = Number.POSITIVE_INFINITY;

        while (canStreamResumeRepair(continueCount, MAX_LLM_CONTINUATIONS, resumeInkRetry)) {
          const isContinuation = continueCount > 0 && !reasoningOnlyRetry;
          // Only the turn's first teaching request is hedged. Continuations,
          // the startup retry and resumed lectures keep a single request.
          const hedgeThisRequest = TEACHING_HEDGE_ENABLED &&
            continueCount === 0 && !reasoningOnlyRetry && !resumeInkRetry && !resume;
          teachingAttempt = "primary";
          const streamResult = await retryContinuationFetchOnce(() => streamLLMResponse(
            {
              systemPrompt: isContinuation
                ? turnContinuationPrompt
                : turnSystemPrompt,
              userPrompt: resumeInkRetry
                ? resumeInkRetryUserPrompt(resume?.reason, resumeNextRowY(pagePromptInput))
                : isContinuation
                ? [
                    "continue",
                    // A code lesson that stopped early left the panel
                    // half-written and the walk-through mid-example. Name what
                    // is still owed so the continuation finishes the lesson
                    // instead of recapping it.
                    conductor && codeLesson
                      ? codeLessonResumeNote(conductor.status(), codeLesson)
                      : "",
                  ]
                    .filter(Boolean)
                    .join("\n\n")
                : resume
                  ? resumeLessonUserPrompt(
                      conductor && codeLesson
                        ? codeLessonResumeNote(conductor.status(), codeLesson)
                        : null,
                      resume.reason,
                    )
                : question,
              conversationHistory: compactConversationHistory(
                isContinuation
                  ? [
                      ...conversationHistoryRef.current,
                      {
                        user: question,
                        assistant: lessonNarrationText(fullResponse),
                      },
                    ]
                  : conversationHistoryRef.current,
              ),
              proxyUrl: resolveApiUrl("/api/chat"),
              sessionId: sessionId ?? undefined,
              traceId: turnTraceId ?? undefined,
              question,
              hasAuthoritativePlan: Boolean(codeLesson) || Boolean(
                turnPlan &&
                (
                  turnPlan.givens.length > 0 ||
                  turnPlan.derived.length > 0 ||
                  turnPlan.qualitativeClaims.length > 0 ||
                  turnPlan.lawIds.length > 0
                )
              ),
              fastMode: fastModeRef.current,
              codeLesson: Boolean(codeLesson),
              // The retry after a reasoning-only response must speak.
              noReasoning: reasoningOnlyRetry,
              startupRetry: reasoningOnlyRetry && !resumeInkRetry ? startupRetryReason : undefined,
              hasUsableContent: STREAM_SEGMENTS_LIVE ? () => usableTeachingStepReceived : undefined,
              // A silent first request is raced by a reasoning-off copy; the
              // first to speak wins and only its words reach the parser.
              hedge: hedgeThisRequest ? { afterMs: TEACHING_HEDGE_AFTER_MS } : undefined,
              onRequestStart: ({ attempt, startedAt }) => {
                teachingRequestStartedAt ??= startedAt;
                tel.mark("teaching-request", { attempt });
              },
              onHedgeStart: ({ afterMs }) => {
                tel.mark("teaching-hedge-start", { after_ms: afterMs });
              },
              onHedgeWinner: ({ winner, firstContentTokenMs }) => {
                teachingAttempt = winner;
                tel.mark("teaching-hedge-winner", { winner, first_content_token_ms: firstContentTokenMs });
              },
              signal: abortController.signal,
              onTraceId: (id) => {
                currentTraceIdRef.current = id;
                tel.setTrace(id, sessionId ?? undefined);
              },
            },
            (delta) => {
              if (!isCurrentTurn()) {
                return;
              }
              endThinking({ phase: "first_token", delta_chars: delta.length });
              if (!teachingFirstTokenMarked) {
                teachingFirstTokenMarked = true;
                tel.mark("teaching-first-token", { ms_since_request: msSinceTeachingRequest(), attempt: teachingAttempt });
              }
              if (delta.includes("[")) {
                tutorDebug("parser", "draw tag delta", {
                  delta_chars: delta.length,
                  preview: delta.slice(0, 80),
                });
              }
              const piece = markup ? markup.push(delta) : delta;
              if (piece) {
                parser.push(piece);
                const boundaryText = stepBoundaryTail + piece;
                stepBoundaryTail = boundaryText.slice(-("[/STEP]".length - 1));
                if (STREAM_SEGMENTS_LIVE && !usableTeachingStepReceived && /\[\/STEP\]/i.test(boundaryText)) {
                  flushBufferedSegment();
                }
              }
            },
          ), {
            // A continuation whose request never reached the server (b97d2500:
            // the student's network dropped it) is asked once more; nothing of
            // it was parsed or spoken, so the lesson simply carries on.
            enabled: isContinuation && !resumeInkRetry,
            signal: abortController.signal,
            isCurrent: isCurrentTurn,
            onRetry: () => tel.mark("teaching-continuation-retry", { continuation: continueCount }),
          });

          throwIfTurnCancelled();
          fullResponse += streamResult.text;
          traceId = streamResult.traceId;
          lastStreamStats = streamResult.streamStats;

          if (cancelRef.current) {
            break;
          }

          // Reasoning-only starvation: the model spent its budget thinking and
          // emitted no spoken content. Retry the original question once instead
          // of failing the turn (upstream already raised the token ceiling).
          const reasoningOnlyChunk =
            (!usableTeachingStepReceived && streamResult.streamStats?.firstContentTimedOut === true) ||
            (streamResult.text.trim().length === 0 && (streamResult.streamStats?.reasoningChars ?? 0) > 0);
          if (
            reasoningOnlyChunk &&
            !reasoningOnlyRetry &&
            continueCount < MAX_LLM_CONTINUATIONS
          ) {
            const retryReason: TeachingStartupRetryReason = streamResult.streamStats?.firstContentTimedOut
              ? "first_content_timeout"
              : "reasoning_only";
            startupRetryReason = continueCount === 0 && !resume && !resumeInkRetry ? retryReason : undefined;
            reasoningOnlyRetry = true;
            continueCount += 1;
            tutorDebug("turn", "reasoning-only response, retrying question", {
              reasoning_chars: streamResult.streamStats?.reasoningChars ?? 0,
            });
            tel.mark("teaching-startup-retry", {
              reason: retryReason,
              reasoning_chars: streamResult.streamStats?.reasoningChars ?? 0,
            });
            if (!usableTeachingStepReceived) {
              bufferedSegment = null;
              startupControlSegments = [];
              stepBoundaryTail = "";
              fullResponse = "";
              markup = codeLesson ? null : new LectureMarkupBuffer();
              parser = new IncrementalTagParser({
                preserveStepSpeech: !codeLesson,
                onSegmentReady: parser.onSegmentReady,
              });
              resumeInkGate?.reset();
              conductor = createTurnConductor();
              focusFold = createStreamedFocusFold(activeDiagram, { codeLesson: Boolean(codeLesson) });
              // lesson-figures-retry:begin
              // Nothing played: the retried response moves through the figures from where this turn began.
              lessonFigureCues.length = 0;
              lessonFigureCues.push(...lessonFigureStart);
              // lesson-figures-retry:end
            }
            continue;
          }
          reasoningOnlyRetry = false;
          startupRetryReason = undefined;

          // A code lesson is finished when its beats are, not when the text
          // happens to end on a full stop. The buffered segment has not been
          // conducted yet, so flush it before asking what is left.
          flushBufferedSegment();
          const codeLessonProgress = conductor?.status() ?? null;
          const beatsLeft = codeLessonProgress
            ? codeLessonProgress.missingBlockIds.length + codeLessonProgress.unshownFrameCount
            : 0;
          // Only continue while continuing is still achieving something. A
          // model that returns the same stuck chunk would otherwise burn every
          // continuation on it and delay the end of the turn.
          const codeLessonUnfinished = beatsLeft > 0 && beatsLeft < beatsLeftBefore;
          beatsLeftBefore = beatsLeft;
          if (codeLessonUnfinished) {
            tutorDebug("turn", "code lesson stopped early, continuing", {
              missing_blocks: codeLessonProgress?.missingBlockIds.length ?? 0,
              unshown_frames: codeLessonProgress?.unshownFrameCount ?? 0,
              continuation: continueCount + 1,
            });
          }

          const chunkIncomplete = isTeachingResponseIncomplete(
            streamResult.text,
            fullResponse,
            previousChunk,
          );
          // At the last continuation, an open STEP may already contain a valid
          // WRITE held by markup/parser. Drain it before deciding there was no
          // ink; otherwise the retry discards work the model actually wrote.
          if (
            resumeInkGate && !resumeInkGate.hasInk() && resumeInkAttempts < 1 &&
            shouldRepairResumeWithoutInk(chunkIncomplete, continueCount, MAX_LLM_CONTINUATIONS)
          ) {
            const pending = markup?.finish();
            if (pending) parser.push(pending);
            parser.flush();
            flushBufferedSegment();
          }
          if (
            resumeInkGate && !resumeInkGate.hasInk() && resumeInkAttempts < 1 &&
            shouldRepairResumeWithoutInk(chunkIncomplete, continueCount, MAX_LLM_CONTINUATIONS)
          ) {
            // No command has been queued or spoken: throw the no-ink attempt
            // away when it ended cleanly or exhausted normal continuations.
            resumeInkAttempts += 1;
            resumeInkRetry = true;
            parser.flush();
            flushBufferedSegment();
            parser = new IncrementalTagParser({
              preserveStepSpeech: !codeLesson,
              onSegmentReady: parser.onSegmentReady,
            });
            resumeInkGate.reset();
            markup = new LectureMarkupBuffer();
            fullResponse = "";
            previousChunk = "";
            continueCount += 1;
            tel.mark("resume-without-ink-retry", { attempt: resumeInkAttempts });
            continue;
          }
          resumeInkRetry = false;
          if (
            !codeLessonUnfinished &&
            !chunkIncomplete
          ) {
            break;
          }

          previousChunk = streamResult.text;
          continueCount += 1;
          if (continueCount > MAX_LLM_CONTINUATIONS) {
            break;
          }

          tutorDebug("turn", "continuing truncated LLM response", {
            continuation: continueCount,
            response_chars: fullResponse.length,
          });
        }

        const streamStats = lastStreamStats;

        tutorDebug("turn", "LLM stream finished", {
          response_chars: fullResponse.length,
          trace_id: traceId,
          stream_stats: streamStats,
          segments_so_far: collectedSegmentsRef.current.length,
          continuations: continueCount,
        });

        if (cancelRef.current) {
          turnCancelled = true;
          return;
        }

        if (traceId) {
          currentTraceIdRef.current = traceId;
          tel.setTrace(traceId, sessionId ?? undefined);
        }

        if (!thinkingEnded) {
          endThinking({ phase: "no_first_token" });
        }

        if (markup) {
          const extra = markup.finish();
          if (extra) parser.push(extra);
        }
        const rawResponse = markup ? markup.text() : fullResponse;

        parser.flush();
        // Flush the final segment through verified-scene ownership filtering.
        flushBufferedSegment();
        flushFocusFold();
        throwIfTurnCancelled();
        if (resumeInkGate && !resumeInkGate.hasInk()) {
          page.failureTelemetry = {
            ...page.failureTelemetry, subject: page.failureTelemetry?.subject ?? "other", failed: true,
            stage: "teaching", code: "lesson_not_taught",
          };
          const message = "The lesson could not resume with board writing. Please try Continue lesson again.";
          tel.mark("resume-without-ink", { attempts: resumeInkAttempts + 1 });
          turnCancelled = true;
          if (resume) offerPausedLessonResume(resume);
          emitError({ message, question });
          setNarrationText(message);
          setCurrentSegmentText(message);
          return;
        }
        if (STREAM_SEGMENTS_LIVE && !usableTeachingStepReceived) {
          page.failureTelemetry = {
            ...page.failureTelemetry, subject: page.failureTelemetry?.subject ?? "other", failed: true,
            stage: "teaching", code: "lesson_not_taught",
          };
          const message = "The tutor did not return a usable teaching step. Please try asking again.";
          tel.mark("thinking-unusable-response", { response_chars: rawResponse.length });
          emitError({ message, question });
          setNarrationText(message);
          setCurrentSegmentText(message);
          return;
        }
        // A tag the model wrote on its own line waits for the words it belongs
        // to; if the response ended on one, it still has to reach the board.
        if (conductor) {
          const leftover = conductor.finish();
          if (codeLesson && leftover.segments.some(segmentNeedsFigure)) {
            ensureFigureIntro();
          }
          for (const seg of leftover.segments) {
            enqueueSegment(seg, turnGeneration);
          }
        }
        throwIfTurnCancelled();
        const responseText = rawResponse.trim();
        rawResponseRef.current = responseText;

        if (responseText.length === 0) {
          if (!isCurrentTurn()) {
            return;
          }
          page.failureTelemetry = {
            ...page.failureTelemetry, subject: page.failureTelemetry?.subject ?? "other", failed: true,
            stage: "teaching", code: "lesson_not_taught",
          };
          const reasoningOnly = (streamStats?.reasoningChars ?? 0) > 0;
          const message = reasoningOnly
            ? "the ai couldn't generate a response. try rephrasing"
            : "the ai returned an empty response. try asking again.";
          tutorDebug("turn", "empty response", {
            reasoning_chars: streamStats?.reasoningChars ?? 0,
            stream_stats: streamStats,
          });
          setNarrationText(message);
          setCurrentSegmentText(message);
          emitError({ message, question });
          return;
        }

        tutorDebug("turn", "planning lesson from full response");
        throwIfTurnCancelled();
        enqueueLessonOpening();
        if (codeLesson && !(resume && resume.figureDrawn)) ensureFigureIntro();

        await awaitCurrentTurn(processResponseText(
          responseText,
          introSegments,
          STREAM_SEGMENTS_LIVE,
          turnGeneration,
          givenSegments,
          // The stopped lesson's withheld labels belong to the part of it the
          // student has not reached yet; a doubt must not reveal them.
          // A doubt's own figure keeps them too: replay never flushes a doubt.
          // lesson-figures-batch: the same preparation cursor as the stream.
          { revealDeferredAnnotations: !doubt, errorQuestion: question, lessonFigures: lessonFigurePrep },
        ), isCurrentTurn);

        const finalNarration =
          responseText.length > 0 ? lessonNarrationText(responseText) : narrationText;

        if (finalNarration.trim() && !turnCancelled && !cancelRef.current) {
          conversationHistoryRef.current = compactConversationHistory([
            ...conversationHistoryRef.current,
            {
              user: question,
              assistant: finalNarration,
            },
          ]);

          if (liveSave && rawResponseRef.current) {
            // The rows are on the server already; this states the turn
            // complete with its whole response. A lesson opened its page with
            // the runtime CLEAR; a doubt continues its lesson's page under its
            // own title unless that page never reached the server.
            const completed = liveSave.complete({ rawResponse: rawResponseRef.current });
            void completed.then((result) => {
              // Fill the next home cards once the question is in saved history.
              // The endpoint deduplicates tabs and enforces its model-call budget.
              if (result.ok) void fetch("/api/home-suggestions", { method: "POST", cache: "no-store" }).catch(() => undefined);
            });

            if (onComplete) {
              const saved = await completed;
              if (!isCurrentTurn() || turnCancelled || cancelRef.current) {
                return;
              }
              if (saved.ok) {
                if (
                  !recordingAudioCaptureComplete(recordedSegmentsRef.current) ||
                  !recordingAudioPersistenceComplete(liveSave.submittedRows(), saved.turn.segments)
                ) {
                  // Preserve the partial board for diagnosis; no second save.
                  // Only automatic recordings have an onComplete callback.
                  emitError({
                    message: "lecture recording saved, but narration audio was not fully persisted; replay may be silent",
                    question,
                  });
                } else {
                  onComplete();
                }
              } else {
                emitError({
                  message: `could not save the lecture recording (${saved.reason})`,
                  question,
                });
              }
            }
          }
        }
      } catch (error) {
        const wasCurrentTurn = isCurrentTurn();
        // Stop leftover planner and teaching requests so the next question is
        // not refused while this one is already on the error toast.
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
        if (isBenignTurnAbort(error)) {
          turnCancelled = true;
          endThinking({ phase: "cancelled" });
          return;
        }

        if (cancelRef.current) {
          turnCancelled = true;
          return;
        }

        if (!wasCurrentTurn) {
          turnCancelled = true;
          return;
        }

        console.error("Tutor error:", error);
        resumeFailed = Boolean(resume);
        const billing = parseBillingFailureFromUnknown(error);
        page.failureTelemetry = {
          ...page.failureTelemetry, subject: page.failureTelemetry?.subject ?? "other", failed: true,
          ...(billing ? billingFailureTelemetry(billing) : { stage: "teaching", code: error instanceof TeachingTransportError ? "transport_error" : "lesson_not_taught" } as const),
        };
        let message = "something went wrong. try asking again.";
        if (billing) {
          message = studentBillingMessage(billing.code);
        } else if (error instanceof TeachingTransportError) {
          message = "network error. check your connection";
        } else if (error instanceof Error && /tts|audio|elevenlabs|speech/i.test(error.message)) {
          message = "audio generation failed. the lesson continues without voice";
        } else if (error instanceof Error && (error.name === "TimeoutError" || /timeout|aborted|abort|did not start in time/i.test(error.message))) {
          message = "the request took too long. try asking again.";
        }
        setNarrationText(message);
        setCurrentSegmentText(message);
        emitError({ message, question, billing: billing ?? undefined });
        endThinking({ phase: "error" });
      } finally {
        if (
          turnGeneration === turnGenerationRef.current &&
          ((!turnCancelled && !cancelRef.current) || (resume && cancelRef.current))
        ) {
          // A stream failure can occur after the intro was enqueued. Do not expose
          // an idle UI until that exact turn's ink has settled; otherwise the next
          // question resets scene ownership underneath commands still in flight.
          for (const queueRef of [segmentChainRef, drawChainRef]) {
            let queueTimeoutId: number | undefined;
            await Promise.race([
              queueRef.current.catch(() => undefined),
              new Promise<void>((resolve) => {
                queueTimeoutId = window.setTimeout(resolve, 20_000);
              }),
            ]).finally(() => window.clearTimeout(queueTimeoutId));
          }
        }

        if (
          resume && shouldRestoreResumeOffer(
            resumeFailed, cancelRef.current, turnGeneration, turnGenerationRef.current,
          )
        ) offerPausedLessonResume(resume);
        if (turnAbortRef.current === abortController) {
          turnAbortRef.current = null;
        }
        endWsConnect({ ok: false, reason: "turn_complete_without_connect_event" });
        if (!thinkingEnded) {
          endThinking({ phase: turnCancelled ? "cancelled" : "turn_complete" });
        }

        tel.meta({
          total_duration_ms: tel.durationMs(),
          segment_count: collectedSegmentsRef.current.length,
          total_draw_ms: turnStatsRef.current.drawMs,
          total_tts_chars: turnStatsRef.current.ttsChars,
          verified_diagram_id: segmentPlanStatsRef.current.activeDiagramId,
          verified_diagram_name: segmentPlanStatsRef.current.activeDiagramName,
          diagram_planned_segment_count: segmentPlanStatsRef.current.plannedSegmentCount,
          diagram_intro_segment_count: segmentPlanStatsRef.current.introSegmentCount,
          diagram_llm_segment_count: segmentPlanStatsRef.current.llmSegmentCount,
          diagram_blocked_unverified_draw_commands:
            segmentPlanStatsRef.current.blockedUnverifiedDrawCommands,
          diagram_dropped_marker_only_segments:
            segmentPlanStatsRef.current.droppedMarkerOnlySegments,
          question_preview: question.slice(0, 120),
          cancelled: turnCancelled,
          turn_kind: doubt ? "doubt" : resume ? "resume" : "lesson",
        });

        tutorDebug("turn", "turn complete", {
          cancelled: turnCancelled,
          segment_count: collectedSegmentsRef.current.length,
          total_draw_ms: turnStatsRef.current.drawMs,
          total_tts_chars: turnStatsRef.current.ttsChars,
        });
        markTurnCompleted(terminal);

        // A finished DSA lesson keeps its panel up and unlocks type-along. A
        // doubt finishes nothing: the lesson it paused continues after this.
        if (!turnCancelled && !cancelRef.current && !doubt) {
          codeLessonControllerRef?.current?.markLessonComplete();
        }

        finishLectureUi(turnGeneration);
        if (doubt) {
          // Offer even when the doubt was cancelled or empty: the original
          // lecture is still paused and the student can pick it up.
          offerPausedLessonResume();
        }

        if (turnTelemetryRef.current === tel) {
          turnTelemetryRef.current = null;
        }
        void tel.flush();
      }
    },
    [
      sessionId,
      isDraft,
      boardPageRef,
      boardShowsStoppedReplayRef,
      setLiveTurnKind,
      commitDraftBoard,
      boards,
      narrationText,
      phaseRef,
      processResponseText,
      enqueueSegment,
      enqueueVerifiedIntro,
      beginBoardEpoch,
      captureNotesEpoch,
      narrationSinceEpochRef,
      boardLoaded,
      revokeUnreferencedReplayBlobUrls,
      finishLectureUi,
      offerPausedLessonResume,
      hasPausedLesson,
      clearPausedLesson,
      ensureTTSClient,
      whiteboardRef,
      pendingQuestionRef,
      liveQuestionRef,
      setInputInteracted,
      setLiveQuestion,
      cancelRef,
      isPausedRef,
      setIsPaused,
      setIsReplaying,
      setLastError,
      emitError,
      onComplete,
      onSpeechStartupStatus,
      onVoiceDegraded,
      turnActiveRef,
      turnGenerationRef,
      turnAbortRef,
      collectedSegmentsRef,
      recordedSegmentsRef,
      rawResponseRef,
      currentTraceIdRef,
      segmentChainRef,
      drawChainRef,
      turnStatsRef,
      segmentPlanStatsRef,
      fbdPhaseMarkedRef,
      fbdPhaseStartedRef,
      activeVerifiedDiagramRef,
      setActiveVerifiedDiagram,
      codeLessonControllerRef,
      boardLayoutRef,
      turnTelemetryRef,
      conversationHistoryRef,
      fastModeRef,
      familiarityRef,
      voicePreferencesRef,
      pendingVoicePreferencesRef,
      ttsClientRef,
      teachingPrefsRef,
      storedTurnsRef,
      pendingSegmentCountRef,
      setBoards,
      setPhase,
      setNarrationText,
      setCurrentSegmentText,
      speedRef,
    ],
  );

  /**
   * Ask a question. Every exit of a billed turn saves it, in this one
   * `finally`: completion, Stop, a board switch, a 402 or any error, a planning
   * failure (kept as a stopped turn with its question, so the board can offer
   * it again) and an exception nobody caught. Closing is idempotent, so a turn
   * Stop already closed, or one that completed, is left as it is.
   */
  const admissionBoardRef = useRef(sessionId);
  useLayoutEffect(() => { admissionBoardRef.current = sessionId; }, [sessionId]);
  const handleQuestion = useCallback(
    async (rawQuestion: string, options?: HandleQuestionOptions) => {
      // A tab left open across a deploy would teach with the old bundle's
      // figures. A new lesson reloads into the current build and asks the
      // same question there; doubts and resumes stay on this page.
      if (!options?.doubt && !options?.resume && reloadStaleTabForQuestion(rawQuestion)) {
        // The question travels with the reload in ?q=: nothing is pending on
        // this page (a flush or retry would ask again), and the input bar
        // must not say the lesson could not start.
        pendingQuestionRef.current = null;
        options?.onAdmission?.(true);
        return;
      }
      // Audio unlock stays in the user gesture; title/billing wait for admission.
      ensureTTSClient().unlockAudio?.();
      if (!boardLoaded || !isWhiteboardReadyToDraw(whiteboardRef.current)) {
        options?.onAdmission?.(false);
        return teachQuestion(rawQuestion, options, { handle: null });
      }
      if (!sessionId || phaseRef.current !== "idle" || turnActiveRef.current || pendingSegmentCountRef.current > 0) {
        options?.onAdmission?.(false); return;
      }
      const generation = turnGenerationRef.current;
      const saveExit: LiveTurnSaveExit = { handle: null };
      let admittedOptions = options;
      const admissionCurrent = () => admissionBoardRef.current === sessionId && turnGenerationRef.current === generation && phaseRef.current === "idle" && !turnActiveRef.current;
      const receipt = lessonAdmission().start(cancelRef, sessionId, {
        current: admissionCurrent,
        // Creation must not consume the fresh-history read's bounded window.
        prepare: isDraft && commitDraftBoard
          ? async () => { await commitDraftBoard(); return true; }
          : undefined,
        validate: async (signal) => {
          // A stale draft prop or unavailable GET never stands for empty history.
          if (signal.aborted || !admissionCurrent()) return false;
          const detail = await fetchBoardDetail(sessionId, { signal }).catch(() => null);
          if (signal.aborted || !admissionCurrent()) return false;
          if (!detail) {
            if (admissionBoardRef.current === sessionId && turnGenerationRef.current === generation) {
              emitError({ message: "The lesson could not start. Check your connection and try again.", question: rawQuestion });
            }
            return false;
          }
          const saved = detail.turns;
          liveTurnSave().observeBoard(sessionId, saved);
          if (!options?.resume) return true;
          const fresh = currentPausedLesson(options.resume, liveTurnSave().resumeTurns(sessionId, saved));
          if (!fresh) return false;
          admittedOptions = { ...options, resume: fresh };
          return true;
        },
        run: async () => {
          let threw = false;
          let cancelled = false;
          try {
            return await teachQuestion(rawQuestion, admittedOptions, saveExit);
          } catch (error) {
            threw = true;
            cancelled = isBenignTurnAbort(error);
            const terminal = turnTerminalRecordFor(saveExit);
            // An exception thrown while planning escaped the body's own catch.
            // Release the turn it left in "thinking" instead of hanging there.
            if (!cancelled && terminal.started && terminal.generation === turnGenerationRef.current) {
              console.error("Tutor error:", error);
              turnAbortRef.current?.abort();
              turnAbortRef.current = null;
              emitError({ message: "something went wrong. try asking again.", question: rawQuestion });
              finishLectureUi(terminal.generation);
            }
            throw error;
          } finally {
            saveExit.handle?.close();
            const terminal = turnTerminalRecordFor(saveExit);
            // Early returns that cannot carry a reason of their own: a newer
            // turn or Stop took over, or begin-turn refused before the save.
            const inferredReason = terminal.generation !== turnGenerationRef.current ? "superseded"
              : cancelRef.current ? "stopped" : saveExit.handle === null ? "begin_turn_refused" : null;
            settleTurnTerminalRecord(terminal, { threw, cancelled, inferredReason },
              (event, details) => tutorDebug("turn", event, details));
          }
        },
      });
      void receipt.admitted.then((admitted) => options?.onAdmission?.(admitted));
      return receipt.finished;
    },
    [teachQuestion, boardLoaded, sessionId, isDraft, commitDraftBoard, cancelRef, ensureTTSClient, phaseRef, turnActiveRef, turnGenerationRef, turnAbortRef, pendingSegmentCountRef, pendingQuestionRef, whiteboardRef, emitError, finishLectureUi],
  );

  useEffect(() => {
    if (!boardLoaded || typeof window === "undefined") {
      return;
    }

    let frameId = 0;
    let cancelled = false;

    const flushPendingQuestion = () => {
      if (cancelled) {
        return;
      }

      const pendingQuestion = pendingQuestionRef.current;
      if (!pendingQuestion?.trim()) {
        return;
      }

      if (!shouldFlushPendingQuestion({
        pendingQuestion,
        boardLoaded,
        hasWhiteboard: isWhiteboardReadyToDraw(whiteboardRef.current),
        phase: phaseRef.current,
        turnActive: turnActiveRef.current,
        pendingSegmentCount: pendingSegmentCountRef.current,
      })) {
        frameId = scheduleFrame(flushPendingQuestion);
        return;
      }

      pendingQuestionRef.current = null;
      const queued = pendingQuestionOptionsRef.current;
      pendingQuestionOptionsRef.current = null;
      void handleQuestion(
        pendingQuestion,
        queued && queued.question === pendingQuestion ? queued.options : undefined,
      );
    };

    flushPendingQuestion();

    return () => {
      cancelled = true;
      if (frameId !== 0) {
        cancelFrame(frameId);
      }
    };
  }, [
    boardLoaded,
    handleQuestion,
    pendingQuestionRef,
    pendingSegmentCountRef,
    phaseRef,
    turnActiveRef,
    whiteboardRef,
  ]);

  return { handleQuestion };
}
