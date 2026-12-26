import { parseScientificStyleLecture, withScientificStyleNativeRepresentation, type ScientificStyleLecture } from "@/lib/scene/scientificStyleLecture";
import { selectProductionNativeSourceRepresentation } from "@/features/tutor-session/lib/scene/productionSceneSelection";
import { parseCurveLabelSwitch, parseDiagramYieldPolicy } from "@heytutor/scene-engine";
/**
 * Runs one whole lecture turn without a browser.
 *
 * The admin playground answers "did the lecture finish"; it cannot answer "was
 * the lecture any good", because everything worth grading (which figure was
 * committed, what the tutor actually said, which rows it wrote) only exists
 * inside a React turn. This module replays that turn's non-DSA path against the
 * running dev server: same planners, same scene validation, same representation
 * fallback, and the teaching prompt comes from `buildTurnTeachingPrompt`, the
 * module the live hook uses. What it drops is presentation only: Konva, TTS,
 * persistence, and cancellation.
 */
import { renderSceneSvg } from "../../../../packages/scene-engine/scripts/lib/renderSceneSvg";
import {
  parseDrawingCommands,
  resolveVerifiedDiagramFocusTargets,
  verifiedDiagramHasDrawableInk,
  type DrawCommand,
  type VerifiedDiagram,
  type TutorSegment,
} from "@heytutor/drawing";
import { repairLectureMarkup } from "../../features/tutor-session/lib/turn/lectureCueRepair";
import {
  classifyDsaQuestion,
  createFallbackTurnPlanV3,
  normalizeTutorQuestion,
  planAndSolveProblemV1,
  planSceneDocumentWithRepair,
  planTurnV3,
  subjectFromRejectedTurnPlanOutcomes,
  questionRequiresVisual,
  revalidateScenePlanWithRepairResult,
  streamLLMResponse,
  type ProblemAuthorityV1Response,
  type SceneCandidateValidation,
  type ScenePlannerRequestOutcome,
  type ScenePlanWithRepairResult,
  type SubjectFamiliarity,
  type TurnPlanRequestOutcome,
} from "@heytutor/tutor-core";
import {
  FIGURE_SOURCES,
  SCIENTIFIC_STYLE_PALETTES,
  buildSolverAuthorityProjection,
  reconcileTurnPlanWithSolver,
  verifyTurnPlanAgainstSolver,
  type FigureSource,
  type SceneCompletionDiagnosticsV3,
  type TurnPlanV3,
} from "@heytutor/scene-engine";
import {
  deriveSceneGate as deriveProductionSceneGate, selectProductionFastRepresentation, selectProductionScene, validateProductionSceneCandidate,
  settleSelectionDegradation, type DroppedSceneCandidate, type ProductionSceneGate, type ValidatedSceneCandidate,
} from "@/features/tutor-session/lib/scene/productionSceneSelection";
import { chemistryRefusesPlannerFigure, diagramStrategyAllowsFigureSource, strictAdmitsOwningOpticsArchetype } from "@/features/tutor-session/lib/scene/diagramStrategy";
import { resolveOpticsArchetypeInStrict } from "@/lib/scene/diagramStrategy.server";
import { buildVerifiedDiagramPresentation } from "@/features/tutor-session/lib/scene/verifiedScenePresentation";
import {
  type RepresentationTier,
} from "@/features/tutor-session/lib/scene/representationFallback";
import {
  PROBLEM_AUTHORITY_DEADLINE_MS,
  SCENE_PLANNER_DEADLINE_MS,
  REQUIRED_DIAGRAM_RETRY_ENABLED,
  OTHER_SUBJECT_BLOCK_FLOW_ENABLED,
  blockFlowEligibleTurn,
  TURN_PLAN_DEADLINE_MS,
  selectBestAvailableTurnPlan,
  turnPlanNeedsNumericAuthority,
  waitForRequiredScenePeers,
} from "@/features/tutor-session/lib/scene/diagramGeneration";
import { BLOCK_FLOW_REVIEW_TIMEOUT_MS, reviewBlockFlowScene, withRestatedProcess } from "@/features/tutor-session/lib/scene/blockFlowReview";
import {
  runScenePlanningOverlap,
  type SpeculationAbortReason,
} from "@/features/tutor-session/lib/scene/planningOverlap";
import { buildTurnTeachingPrompt, figureExampleSpeciesOf } from "@/features/tutor-session/lib/turn/turnTeachingPrompt";
import { lessonDiagramSourceOf, lessonFiguresMayPlan, planLessonFigures } from "@/features/tutor-session/lib/turn/lessonFigurePlan";
import { laterFigurePromptOf } from "@/features/tutor-session/lib/scene/lessonFigureSequence";
import { lessonFigureAsksOf, type LessonFigureAsk, type LessonFigureId } from "@/lib/boards/lessonFigures";
import { isTeachingResponseIncomplete } from "@/features/tutor-session/lib/turn/segmentPlanning";
import { MAX_LLM_CONTINUATIONS } from "@/features/tutor-session/constants";
import { parseDiagramSubject, type DiagramSubject } from "@heytutor/tutor-core";
import { sceneDeclineExperimentGuidance, type SceneDeclinePolicy } from "./sceneDeclineExperiment";
import { createPlannerEvidence, recordPlannerResponse, recordRejectedOperatorCalls, retainValidationIssue, type PlannerEvidence, type RetainedValidationIssue } from "./plannerEvidence";
import {
  classifyDiagramEmptyCause,
  evaluationDecision,
  supplementCandidateErrorCodes,
  type DiagramEmptyCause,
  type DiagramEvalArm,
  type PlannerUsageSummary,
} from "./diagramEval";
import {
  buildDiagramExampleCatalogue,
  type DiagramExampleCatalogue,
  type DiagramExemplar,
} from "./diagramExamples";
import {
  pickDiagramExamples,
  type DiagramExamplePickerRecord,
} from "./diagramExamplePicker";
import { fetchVisualNeedAssessment, type VisualNeedAssessment } from "@/features/tutor-session/lib/scene/visualNeedClient";
import { LAB_VISUAL_NEED_POLICY, visualNeedQuestionHash, type LabVisualNeedEvidence } from "./labVisualNeed";
import { labStrategyDecision, pickProductionLabExamples } from "./productionLabProfile";
import type { LabSpendMode } from "./labSpend";
import { retainSolverEvidence, type SolverEvidence } from "./solverEvidence";
import {
  LabReferencePictureStep,
  referencePictureTextOnlyAction,
  startsReferencePictureEarly,
  type LabReferencePictureImage,
  type LabReferencePictureRecord,
} from "./labReferencePicture";

export interface LectureStep {
  index: number;
  /** Spoken text of the step with every tag removed. */
  speech: string;
  tags: { type: string; params: number[]; text?: string }[];
}

export interface LecturePlanningStages {
  turnPlanMs: number;
  /** ProblemIR plus solver, from request to answer; 0 when not needed. */
  problemIrMs: number;
  deterministicFigureMs: number;
  /** Start to result of the scene planner run that was used. */
  scenePlannerMs: number;
  /** Remaining scene-planning deadline budget when the overlap run completed. */
  deadlineRemainingMs?: number;
  revalidateMs: number;
  /** Scene planner requests launched by the shared overlap orchestrator. */
  plannerCalls?: number;
  /** The speculative run started during ProblemIR produced the scene. */
  speculative: boolean;
  /** Scene planning was started again on the final facts. */
  restarted: boolean;
  speculationAbort: SpeculationAbortReason | null;
}

export interface LectureExamplePickerRecord extends DiagramExamplePickerRecord {
  /** The ProblemIR request was in flight during at least part of the picker call. */
  overlappedProblemIr: boolean;
  /** Picker time beyond ProblemIR completion; zero means it added no planning wait. */
  criticalPathMs: number;
}

export interface LectureRun {
  probeId: string;
  topicId: string;
  unitId: string;
  difficulty: string;
  question: string;
  familiarity: SubjectFamiliarity;
  arm?: DiagramEvalArm;
  figureOnly?: boolean;
  /** Full accepted inputs for offline selection replay; absent on historical runs. */
  figureReplayInputs?: {
    schemaVersion: "lecture-figure-replay-inputs/v1";
    selection: Parameters<typeof selectProductionScene>[0];
    authority: Pick<ProblemAuthorityV1Response, "solverResult" | "audit" | "projection"> | null;
    authorityAttempted: boolean;
  } | null;
  startedAt: string;
  timings: {
    planMs: number;
    teachMs: number;
    totalMs: number;
    /** Time from turn start until a verified figure was ready to commit. */
    figureCommitMs?: number | null;
    /** Turn start to the first teaching content token (any picture wait included). */
    firstTeachingTokenMs?: number | null;
    /** The live planner stages, measured on the same orchestration. */
    stages?: LecturePlanningStages;
  };
  error: string | null;
  isDsa: boolean;
  plan: {
    visualRequirement: string;
    requiresVisualByStem: boolean;
    givens: unknown[];
    unknowns: unknown[];
    derived: { id: string; symbol?: string; value: unknown; unit?: string }[];
    qualitativeClaims: { id: string; expected: unknown }[];
    lawIds: string[];
    assumptions: unknown[];
  } | null;
  solver: {
    status: string;
    issueCodes: string[];
    hasProjection: boolean;
    projection: unknown;
    /** Missing on historical captures; bounded full numeric-authority evidence. */
    evidence?: SolverEvidence;
  } | null;
  planner?: PlannerUsageSummary;
  /** Observed TurnPlan completions only; absent on historical runs, bounded to three attempts. */
  turnPlanCallOutcomes?: TurnPlanRequestOutcome[];
  /** The actual admitted model result versus the existing handled fallback. */
  turnPlanStatus?: "planned" | "fallback";
  examplePicker?: LectureExamplePickerRecord;
  /** Missing only on historical runs. Null votes mean unavailable evidence, never none. */
  visualNeed?: LabVisualNeedEvidence;
  /** RunLectureOptions.lessonFigures: the plan's picked later views and what the engine drew of them. */
  lessonFigures?: {
    asks: LessonFigureAsk[];
    figures: Array<{ id: LessonFigureId; view: string; family: string | null; tier: string; diagram: VerifiedDiagram }>;
    misses: Array<{ id: LessonFigureId; reason: string }>;
  } | null;
  productionStrategy?: { classifiedSubject: DiagramSubject; strategy: "current" | "strict" };
  /** Only with `--reference-picture`: the live picture tier's outcome, timings and spend. */
  referencePicture?: LabReferencePictureRecord;
  diagram: PlannerEvidence & {
    committed: boolean;
    /** Actual native fallback paint; absent when an earlier verified engine wins. */
    scientificStyle?: ScientificStyleLecture;
    svgPurpose?: "complete_scene_diagnostic";
    /**
     * A representation was built and then refused for carrying no readable
     * label. That is the guard working, not the engine failing to produce one.
     */
    declinedUnreadable: boolean;
    /** Present on new run records; null only when a figure committed. */
    emptyCause?: DiagramEmptyCause | null;
    tier: RepresentationTier | null;
    nonMetric: boolean;
    figureSource?: FigureSource;
    reason: string | null;
    archetypeId: string | null;
    /** The family or archetype construction the figure came from. */
    family: string | null;
    entityIds: string[];
    /** Ids the prompt advertised as FOCUS targets. */
    focusableIds: string[];
    labels: string[];
    annotations: string[];
    /** Text the compiler actually put on the board (label + dimension ink). */
    renderedLabels: string[];
    /** Entity id to the text drawn for it, which is what the tutor may say. */
    labelByEntity: Record<string, string>;
    primitiveCount: number;
    assertionCount: number;
    candidateErrorCodes: string[];
    candidateCount?: number;
    candidateTimings?: Array<{ phase: string; lane: string; pass: string; validationAndCompileMs: number | null; valid: boolean; errorCodes: string[] }>;
    /** Only true for the selected, validated text_only document, not an invalid refusal. */
    plannerDeclined?: boolean;
    /** The semantic process review of a block diagram, when one was drawn. */
    blockFlowReview?: { verdict: string; votes: Array<string | null> } | null;
    /** The process restated for a plan that stated none, when one was asked for. */
    restatedProcess?: { asked: boolean; restated: string | null };
    /** HTTP/parse diagnostics for every scene-planner request in this turn. */
    plannerCallOutcomes?: ScenePlannerRequestOutcome[];
    /** Private lab evidence; raw model text, distinct from deterministic fallback reasons. */
    plannerResponses?: Array<{ phase: string; lane: string; selected: boolean; rawContent: string }>;
    examplesUsed?: Array<Pick<DiagramExemplar,
      "id" | "sourceKind" | "question" | "depicts" | "figureKind" | "family" | "archetype">>;
    /** Final attempted representation only; full planner refusals live in candidateRejections. */
    validationIssues?: RetainedValidationIssue[];
    degradationReason: string | null;
    /** Strict-arm fallback that compiled but was intentionally not rendered. */
    suppressedFallback?: { figureSource: FigureSource; family: string | null } | null;
    /** A candidate that passed validation as a scene but was not the figure drawn. */
    droppedCandidate?: DroppedSceneCandidate | null;
    /** Full proposal outcome; absent when additive completion did not run. */
    completion?: SceneCompletionDiagnosticsV3;
    /** The committed board figure as SVG, so a reviewer sees what the student saw. */
    svg: string | null;
    png?: string | null;
  };
  lessonBudget: { scope: string; minSteps: number; maxSteps: number; boardPages: number };
  givenRows: string[];
  teaching: {
    rawText: string;
    /** The response wrapped its steps in [STEP] tags. The board does not need them. */
    usedStepMarkers: boolean;
    /** FOCUS/ANNOTATE ids the runtime resolver could not match to the figure. */
    unresolvedFocusIds: string[];
    steps: LectureStep[];
    writes: { text: string; x: number | null; y: number | null }[];
    focusIds: string[];
    emphasizeTargets: string[];
    annotateTargets: string[];
    forbiddenTags: string[];
    continuations: number;
    incomplete: boolean;
    contentChars: number;
    reasoningChars: number;
    ttftMs: number | null;
  };
  promptChars: number;
}

export interface RunLectureOptions {
  origin: string;
  cookie: string;
  familiarity?: SubjectFamiliarity;
  fastMode?: boolean;
  /** "hinglish" replays a lesson for the Sarvam voice. */
  narrationLanguage?: "english" | "hinglish";
  probeId?: string;
  topicId?: string;
  unitId?: string;
  difficulty?: string;
  arm?: DiagramEvalArm;
  figureOnly?: boolean;
  /** Evaluation-only override; live turns keep SCENE_PLANNER_DEADLINE_MS. */
  scenePlannerDeadlineMs?: number;
  /** Uses the same subject vocabulary as the live semantic planner. */
  subject?: DiagramSubject;
  productionStrictSubjects?: readonly DiagramSubject[] | null;
  sceneDeclinePolicy?: SceneDeclinePolicy;
  traceId?: string;
  /** Frozen, identity-checked Jev answer for a lab rerun; undefined calls the live service. */
  visualNeedReplay?: VisualNeedAssessment;
  /** Leak-filtered library used only by the planner example evaluation arms. */
  diagramExamples?: readonly DiagramExemplar[];
  /** Built once per round from diagramExamples. */
  diagramExampleCatalogue?: DiagramExampleCatalogue;
  /** Hard-cap accounting hook used by paid lecture-lab runs. */
  onModelCost?: (usd: number) => void;
  /** Replay the live reference picture step (`--reference-picture`); off keeps the lab unchanged. */
  referencePicture?: boolean;
  /** Exact server sample descriptor, pinned by the runner's execution identity. */
  scientificStyle?: ScientificStyleLecture | null;
  /** The planner's later-figures addon and the offline later figures (DIAGRAM_LESSON_FIGURES), as live grants them. */
  lessonFigures?: boolean;
  /** Build the picture with part focus targets (the live begin-turn `referencePicturePartFocus`). */
  referencePicturePartFocus?: boolean;
  /** The shown picture's pixels, so the runner can save what the student saw. */
  onReferencePictureImage?: (image: LabReferencePictureImage) => void;
  spendMode?: LabSpendMode;
  /** Optional artifact capture; the live pipeline remains the authority. */
  onPresentation?: (presentation: {
    diagram: VerifiedDiagram | null;
    opening: TutorSegment | null;
    givens: TutorSegment[];
    intro: TutorSegment[];
  }) => void;
}

/** Structural ink the teaching stream is never allowed to emit. */
const TEACHING_OWNED_TAGS = new Set([
  "WRITE",
  "FOCUS",
  "PAUSE",
  "EMPHASIZE",
  "ANNOTATE",
  "TYPE",
  "FRAME",
]);

function stepBlocks(raw: string): string[] {
  const blocks: string[] = [];
  const pattern = /\[STEP\]([\s\S]*?)(?:\[\/STEP\]|$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

function commandTags(command: DrawCommand): { type: string; params: number[]; text?: string } {
  return command.text === undefined
    ? { type: command.type, params: command.params }
    : { type: command.type, params: command.params, text: command.text };
}

/** `[FOCUS:a,b|spotlight]` names entities; the parser stores them as text. */
function focusIdsFromText(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .split("|")[0]
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export async function runLecture(
  rawQuestion: string,
  options: RunLectureOptions,
): Promise<LectureRun> {
  const question = normalizeTutorQuestion(rawQuestion);
  const familiarity = options.familiarity ?? "normal";
  const fastMode = options.fastMode ?? true;
  const plannerUrl = `${options.origin}/api/chat`;
  const traceId = options.traceId ?? crypto.randomUUID();
  const startedAt = Date.now();
  const scenePlannerDeadlineMs = options.scenePlannerDeadlineMs ?? SCENE_PLANNER_DEADLINE_MS;
  const dsaClassification = classifyDsaQuestion(question);

  const stages: LecturePlanningStages = {
    turnPlanMs: 0,
    problemIrMs: 0,
    deterministicFigureMs: 0,
    scenePlannerMs: 0,
    deadlineRemainingMs: scenePlannerDeadlineMs,
    revalidateMs: 0,
    plannerCalls: 0,
    speculative: false,
    restarted: false,
    speculationAbort: null,
  };
  const run: LectureRun = {
    probeId: options.probeId ?? "",
    topicId: options.topicId ?? "",
    unitId: options.unitId ?? "",
    difficulty: options.difficulty ?? "",
    question,
    familiarity,
    arm: options.arm ?? "current",
    figureOnly: options.figureOnly ?? false,
    figureReplayInputs: null,
    startedAt: new Date(startedAt).toISOString(),
    timings: {
      planMs: 0,
      teachMs: 0,
      totalMs: 0,
      figureCommitMs: null,
      stages,
    },
    error: null,
    isDsa: dsaClassification.isDsa,
    plan: null,
    solver: null,
    planner: {
      calls: 0,
      usageCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      estimatedCostUsd: 0,
      modelCalls: [],
    },
    turnPlanCallOutcomes: [],
    diagram: {
      ...createPlannerEvidence(),
      committed: false,
      declinedUnreadable: false,
      emptyCause: null,
      tier: null,
      nonMetric: false,
      figureSource: "text_only",
      reason: null,
      archetypeId: null,
      family: null,
      entityIds: [],
      focusableIds: [],
      labels: [],
      annotations: [],
      renderedLabels: [],
      labelByEntity: {},
      primitiveCount: 0,
      assertionCount: 0,
      candidateErrorCodes: [],
      candidateCount: 0,
      candidateTimings: [],
      plannerCallOutcomes: [],
      examplesUsed: [],
      validationIssues: [],
      degradationReason: null,
      suppressedFallback: null,
      droppedCandidate: null,
      svg: null,
      png: null,
    },
    lessonBudget: { scope: "", minSteps: 0, maxSteps: 0, boardPages: 0 },
    givenRows: [],
    teaching: {
      rawText: "",
      usedStepMarkers: false,
      unresolvedFocusIds: [],
      steps: [],
      writes: [],
      focusIds: [],
      emphasizeTargets: [],
      annotateTargets: [],
      forbiddenTags: [],
      continuations: 0,
      incomplete: false,
      contentChars: 0,
      reasoningChars: 0,
      ttftMs: null,
    },
    promptChars: 0,
  };
  const referencePicture = options.referencePicture
    ? new LabReferencePictureStep({ origin: options.origin, question, traceId, turnStartedAt: startedAt,
        narrationLanguage: options.narrationLanguage, partFocus: options.referencePicturePartFocus === true })
    : null;
  // Live never asks on a DSA question (nor a doubt or a resume, which the lab does not run).
  if (dsaClassification.isDsa) referencePicture?.exclude("dsa");
  const settleReferencePicture = async () => {
    if (!referencePicture) return;
    const settled = await referencePicture.finish(run.error ? "turn_error" : "turn_ended");
    run.referencePicture = settled.record;
    if (settled.image) options.onReferencePictureImage?.(settled.image);
  };

  try {
    const plannerStartedAt = Date.now();
    let turnPlan: TurnPlanV3;
    let problemAuthority: ProblemAuthorityV1Response | null = null;
    let pickedExamples: DiagramExemplar[] = [];
    const visualNeedPromise = options.visualNeedReplay === undefined
      ? fetchVisualNeedAssessment({ url: `${options.origin}/api/visual-need`, question, traceId })
      : Promise.resolve(options.visualNeedReplay);

    const turnPlanStartedAt = Date.now();
    const plannedTurn = await planTurnV3(question, {
      proxyUrl: plannerUrl,
      timeoutMs: TURN_PLAN_DEADLINE_MS,
      fastMode,
      traceId,
      classifySubject: (options.productionStrictSubjects?.length ?? 0) > 0,
      // As uQH's lesson-figures-ask anchor: never on a DSA lesson.
      lessonFigures: options.lessonFigures === true && !dsaClassification.isDsa,
      onRequestOutcome: (outcome) => {
        // Late unused peers may report after selection; the saved JSON is a snapshot, not a drain.
        if (run.turnPlanCallOutcomes && run.turnPlanCallOutcomes.length < 3) run.turnPlanCallOutcomes.push(outcome);
      },
    });
    stages.turnPlanMs = Date.now() - turnPlanStartedAt;
    run.turnPlanStatus = plannedTurn ? "planned" : "fallback";
    turnPlan = selectBestAvailableTurnPlan(
      undefined,
      plannedTurn?.turnPlan,
      createFallbackTurnPlanV3(question),
      plannedTurn?.peerTurnPlans,
    );
    // As in live, numeric authority starts from the unmerged selected plan
    // while the visual-need request runs beside the turn planner.
    let problemAuthorityPromise: Promise<ProblemAuthorityV1Response | null> | null = null;
    let problemAuthorityFinishedAt: number | null = null;
    if (plannedTurn && turnPlanNeedsNumericAuthority(question, turnPlan)) {
      const remainingAuthorityMs = Math.max(
        1_000,
        scenePlannerDeadlineMs - (Date.now() - plannerStartedAt),
      );
      const problemIrStartedAt = Date.now();
      problemAuthorityPromise = planAndSolveProblemV1(question, turnPlan, {
        proxyUrl: plannerUrl,
        timeoutMs: Math.min(PROBLEM_AUTHORITY_DEADLINE_MS, remainingAuthorityMs),
        fastMode,
        traceId,
      })
        .catch(() => null)
        .then((authority) => {
          stages.problemIrMs = Date.now() - problemIrStartedAt;
          problemAuthorityFinishedAt = Date.now();
          return authority;
        });
    }

    const assessment = await visualNeedPromise;
    const plannerRequirement = turnPlan.visualRequirement;
    const pickerGate = deriveProductionSceneGate({ question, turnPlan, problemIR: null, visualNeedDecision: assessment.decision });
    turnPlan = pickerGate.turnPlan;
    run.visualNeed = { plannerRequirement, assessment, mergedRequirement: turnPlan.visualRequirement,
      origin: options.visualNeedReplay === undefined ? "live_service" : "frozen_replay",
      questionHash: visualNeedQuestionHash(question), policy: LAB_VISUAL_NEED_POLICY };
    const classifiedSubject = plannedTurn?.subject ?? subjectFromRejectedTurnPlanOutcomes(run.turnPlanCallOutcomes ?? []);
    // Match live: rejected-plan consensus is recorded, but cannot enable strict.
    const strategySubject = plannedTurn ? classifiedSubject : "other";
    const pickerDecision = labStrategyDecision(options.arm ?? "current", {
      subject: parseDiagramSubject(options.subject), chemistryLane: pickerGate.chemistryLane,
      codeLesson: false, dsa: dsaClassification.isDsa, doubt: false,
    }, options.productionStrictSubjects, strategySubject);
    if (options.productionStrictSubjects) run.productionStrategy = { classifiedSubject, strategy: pickerDecision.strategy };
    // As live: right after the merged requirement, before the picker and scene
    // planning, for every subject outside the chemistry lane.
    if (referencePicture && options.scientificStyle == null && startsReferencePictureEarly({
      chemistryLane: pickerGate.chemistryLane, visualRequirement: turnPlan.visualRequirement })) {
      referencePicture.start(classifiedSubject, true);
    }
    if (pickerGate.shouldPlanExactScene && pickerDecision.usePickedExamples) {
      const examples = options.diagramExamples ?? [];
      const pickerStartedAt = Date.now();
      const picked = options.productionStrictSubjects ? await pickProductionLabExamples(examples, {
        origin: options.origin, question, plan: turnPlan, traceId, subject: classifiedSubject,
      }) : await pickDiagramExamples(
        examples,
        options.diagramExampleCatalogue ?? buildDiagramExampleCatalogue(examples),
        {
          question,
          plan: turnPlan,
          families: pickerGate.families,
          archetypeId: pickerGate.archetypeId,
          onModelCost: options.onModelCost,
          traceId: options.traceId,
          spendMode: options.spendMode,
        },
      );
      const pickerFinishedAt = Date.now();
      pickedExamples = picked.examples;
      run.examplePicker = {
        ...picked.record,
        overlappedProblemIr: problemAuthorityPromise !== null,
        criticalPathMs: problemAuthorityPromise === null
          ? pickerFinishedAt - pickerStartedAt
          : problemAuthorityFinishedAt === null
            ? 0
            : Math.max(0, pickerFinishedAt - problemAuthorityFinishedAt),
      };
    }

    // Match live (useQuestionHandler): the accepted plan's own subject, never stem words.
    const blockFlowEligible = blockFlowEligibleTurn({
      enabled: OTHER_SUBJECT_BLOCK_FLOW_ENABLED, plannedSubject: plannedTurn?.subject,
      codeLesson: false, dsa: dsaClassification.isDsa,
    });
    const candidateClocks = new WeakMap<Record<string, unknown>, number>();
    const validateCandidateAgainstPlan = (
      candidate: Record<string, unknown>, authoritativePlan: TurnPlanV3,
      problemIR: ProblemAuthorityV1Response["problemIR"] | null,
    ): SceneCandidateValidation<ValidatedSceneCandidate> => {
      const startedAt = performance.now();
      const validation = validateProductionSceneCandidate({ candidate, question, turnPlan: authoritativePlan, problemIR, yieldPolicy: parseDiagramYieldPolicy(process.env.DIAGRAM_YIELD_POLICY), curveLabels: parseCurveLabelSwitch(process.env.DIAGRAM_CURVE_LABELS), blockFlowEligible });
      candidateClocks.set(candidate, performance.now() - startedAt);
      return validation;
    };
    const recordValidation = (response: Parameters<typeof recordRejectedOperatorCalls>[1], validation: SceneCandidateValidation, pass: "initial" | "authority_revalidation") => {
      run.diagram.candidateTimings?.push({ phase: response.phase, lane: response.lane, pass,
        validationAndCompileMs: candidateClocks.get(response.document) ?? null,
        valid: validation.valid, errorCodes: validation.errors.map((error) => error.code),
      });
      recordRejectedOperatorCalls(run.diagram, response, validation, pass);
    };

    type BenchSceneGate = ProductionSceneGate & {
      diagramStrategy: ReturnType<typeof evaluationDecision>;
      examplesUsed: DiagramExemplar[];
      request: ProductionSceneGate["request"] & { workedExamples?: DiagramExemplar[] };
    };
    const deriveSceneGate = (
      planningTurnPlan: TurnPlanV3, authority: ProblemAuthorityV1Response | null,
    ): BenchSceneGate => {
      const gate = deriveProductionSceneGate({
        question, turnPlan: planningTurnPlan, problemIR: authority?.problemIR ?? null, blockFlowEligible,
      });
      const diagramStrategy = labStrategyDecision(options.arm ?? "current", {
        subject: parseDiagramSubject(options.subject), chemistryLane: gate.chemistryLane,
        codeLesson: false, dsa: dsaClassification.isDsa, doubt: false,
      }, options.productionStrictSubjects, strategySubject);
      const examplesUsed = diagramStrategy.usePickedExamples ? pickedExamples : [];
      return {
        ...gate, diagramStrategy, examplesUsed,
        request: {
          ...gate.request, ...(examplesUsed.length > 0 ? { workedExamples: examplesUsed } : {}),
          ...(options.sceneDeclinePolicy && options.sceneDeclinePolicy !== "unchanged" ? {
            planningGuidance: [...(gate.request.planningGuidance ?? []), ...sceneDeclineExperimentGuidance(options.sceneDeclinePolicy)],
          } : {}),
        },
      };
    };

    // Match live: an eligible lesson whose plan states no process may have one restated.
    const restated = await withRestatedProcess({
      question, turnPlan, eligible: blockFlowEligible,
      options: { proxyUrl: plannerUrl, timeoutMs: BLOCK_FLOW_REVIEW_TIMEOUT_MS, fastMode, traceId },
    });
    run.diagram.restatedProcess = { asked: restated.asked, restated: restated.restated };
    turnPlan = restated.turnPlan;
    const planning = await runScenePlanningOverlap<
      ProblemAuthorityV1Response,
      BenchSceneGate,
      NonNullable<ReturnType<typeof selectProductionFastRepresentation>>,
      ScenePlanWithRepairResult<ValidatedSceneCandidate>
    >({
      turnPlan,
      problemAuthority: problemAuthorityPromise,
      // Speculation follows NEXT_PUBLIC_SCENE_SPECULATION like the live hook
      // (SCENE_SPECULATION_ENABLED, default off).
      speculationAllowed: true,
      selectionOrder: (gate) => gate.diagramStrategy.selectionOrder,
      plannerStartedAt,
      deadlineMs: scenePlannerDeadlineMs,
      deriveGate: deriveSceneGate,
      applyAuthority: (planToReconcile, authority) => {
        const reconciledPlan = reconcileTurnPlanWithSolver(
          planToReconcile,
          authority.problemIR,
          authority.solverResult,
        );
        const authorityAudit = verifyTurnPlanAgainstSolver(
          authority.problemIR,
          authority.solverResult,
          reconciledPlan,
          question,
        );
        return {
          turnPlan: reconciledPlan,
          authority: {
            ...authority,
            audit: authorityAudit,
            projection:
              authorityAudit.status === "verified"
                ? buildSolverAuthorityProjection(
                    authority.problemIR,
                    authority.solverResult,
                    authorityAudit,
                  )
                : null,
          },
        };
      },
      fastFigureBlocked: (authority) => authority?.audit.status === "contradiction",
      ...(options.scientificStyle != null ? {
        selectNative: (planningTurnPlan: TurnPlanV3, authority: ProblemAuthorityV1Response | null) =>
          selectProductionNativeSourceRepresentation(question, planningTurnPlan, authority?.problemIR ?? null),
      } : {}),
      selectFast: (planningTurnPlan, authority, gate) =>
        selectProductionFastRepresentation({
          question,
          turnPlan: planningTurnPlan,
          problemIR: authority?.problemIR ?? null,
          families: gate.sceneCapabilities.families,
        }),
      planScene: (gate, planningTurnPlan, sceneRun) =>
        planSceneDocumentWithRepair(
          question,
          (candidate) => validateCandidateAgainstPlan(candidate, planningTurnPlan, sceneRun.getAuthority()?.problemIR ?? null),
          {
            proxyUrl: plannerUrl,
            signal: sceneRun.signal,
            timeoutMs: sceneRun.timeoutMs,
            preserveRequiredGeometry: parseDiagramYieldPolicy(process.env.DIAGRAM_YIELD_POLICY) === "verified_parts",
            holdValidationUntil: sceneRun.holdValidationUntil,
            maxConcurrentRequests: sceneRun.maxConcurrentRequests,
            requestBudget: sceneRun.requestBudget,
            waitForRequiredScenePeers: waitForRequiredScenePeers(planningTurnPlan.visualRequirement),
            fastMode,
            traceId,
            onRequestOutcome: (outcome) => run.diagram.plannerCallOutcomes?.push(outcome),
            onResponse: (response) => recordPlannerResponse(run.diagram, response),
            onCandidateValidation: (response, validation) => recordValidation(response, validation, "initial"),
            ...gate.request,
          },
        ).catch(() => null),
      revalidate: (sceneResult, authoritativeTurnPlan, authority) =>
        revalidateScenePlanWithRepairResult(sceneResult, (candidate) =>
          validateCandidateAgainstPlan(candidate, authoritativeTurnPlan, authority?.problemIR ?? null),
          (response, validation) => recordValidation(response, validation, "authority_revalidation"),
        ),
    });
    turnPlan = planning.turnPlan;
    problemAuthority = planning.authority;
    const { sceneCapabilities, shouldPlanExactScene, shouldAttemptLlmScene } = planning.gate;
    const fastRepresentation = planning.fast;
    // Match live (useQuestionHandler): a block diagram stands only after the process review.
    const { result, review: blockFlowReview } = await reviewBlockFlowScene(planning.scene, {
      question, turnPlan,
      options: { proxyUrl: plannerUrl, timeoutMs: BLOCK_FLOW_REVIEW_TIMEOUT_MS, fastMode, traceId },
    });
    run.diagram.blockFlowReview = blockFlowReview;
    // The singular field belongs to the selected candidate, never to a fallback diagnostic.
    const selectedEvidence = createPlannerEvidence();
    if (result) recordPlannerResponse(selectedEvidence, result.response);
    run.diagram.plannerDeclineReason = selectedEvidence.plannerDeclineReason;
    run.diagram.plannerResponses = result?.candidates.map((candidate) => ({
      phase: candidate.response.phase, lane: candidate.response.lane,
      selected: candidate.selected, rawContent: candidate.response.rawContent,
    })) ?? [];
    run.diagram.archetypeId = planning.gate.archetypeId;
    run.diagram.examplesUsed = planning.gate.examplesUsed.map(({
      id,
      sourceKind,
      question: exampleQuestion,
      depicts,
      figureKind,
      family,
      archetype,
    }) => ({
      id,
      sourceKind,
      question: exampleQuestion,
      depicts,
      figureKind,
      family,
      archetype,
    }));
    Object.assign(stages, {
      deterministicFigureMs: planning.timings.deterministicFigureMs,
      scenePlannerMs: planning.timings.scenePlannerMs,
      revalidateMs: planning.timings.revalidateMs,
      plannerCalls: planning.timings.plannerCalls,
      deadlineRemainingMs: planning.attempts.deadlineRemainingMs,
      speculative: planning.speculation.kept,
      restarted: planning.speculation.restarted,
      speculationAbort: planning.speculation.abortReason,
    });

    const solverAuthorityBlocked = problemAuthority?.audit.status === "contradiction";
    const value =
      !solverAuthorityBlocked && result?.validation.valid ? result.validation.value : undefined;
    run.diagram.plannerDeclined = value?.document.visualDecision.mode === "text_only";
    run.diagram.candidateErrorCodes = Array.from(
      new Set(
        result?.candidates.flatMap((candidate) =>
          candidate.validation.errors
            .filter((issue) => issue.severity === "fatal")
            .map((issue) => issue.code),
        ) ?? [],
      ),
    );
    run.diagram.candidateCount = result?.candidates.length ?? 0;
    if (solverAuthorityBlocked) {
      run.diagram.degradationReason = "solver_contradiction";
    } else if (
      shouldPlanExactScene &&
      !fastRepresentation &&
      (!value || value.document.visualDecision.mode !== "scene")
    ) {
      const skippedExactForMissingCapability = !shouldAttemptLlmScene;
      run.diagram.degradationReason = !result
        ? skippedExactForMissingCapability ? "missing_capability" : "planner_unavailable"
        : value?.document.visualDecision.mode === "text_only" ||
            run.diagram.candidateErrorCodes.some((code) => /unsupported_operator|missing_capability/.test(code))
          ? "missing_capability"
          : "candidate_invalid";
    }

    const sceneSelectionInput: Parameters<typeof selectProductionScene>[0] = {
      question, turnPlan, problemIR: problemAuthority?.problemIR ?? null, sceneCapabilities, blockFlowEligible,
      candidateValidation: result?.validation, fastRepresentation,
      exactFigureSource: planning.figureSource === "verified_recovery" ? "verified_recovery" : "planner",
      solverAuthorityBlocked, requiredRetryEnabled: REQUIRED_DIAGRAM_RETRY_ENABLED,
      completionEnabled: process.env.NEXT_PUBLIC_SCENE_COMPLETION_BY_CONSTRUCTION === "1",
      solverAuthority: problemAuthority ? { problemIR: problemAuthority.problemIR, solverResult: problemAuthority.solverResult } : null,
      policy: {
        preferPlanner: planning.gate.diagramStrategy.strategy === "strict",
        allowedFigureSources: FIGURE_SOURCES.filter((source) => (diagramStrategyAllowsFigureSource(planning.gate.diagramStrategy, source) &&
          !chemistryRefusesPlannerFigure(classifiedSubject, source)) ||
          (source === "native_source" && options.scientificStyle != null && !chemistryRefusesPlannerFigure(classifiedSubject, source))),
        // The lab selects in its own process and never calls begin-turn, so it reads the
        // server's switch from the lab's env with the server's resolver: off unless the
        // lab uses the same optics fallback setting as the dev server.
        admitOwningOpticsArchetype: strictAdmitsOwningOpticsArchetype({ ...planning.gate.diagramStrategy, opticsArchetypeInStrict: resolveOpticsArchetypeInStrict() }),
        admitVerifiedEngineFallback: planning.gate.diagramStrategy.strategy === "strict",
        admitNamedApparatusWithoutAcceptedPlan: run.turnPlanStatus === "fallback",
      },
    };
    run.figureReplayInputs = structuredClone({
      schemaVersion: "lecture-figure-replay-inputs/v1",
      selection: sceneSelectionInput,
      authority: problemAuthority ? {
        solverResult: problemAuthority.solverResult,
        audit: problemAuthority.audit,
        projection: problemAuthority.projection,
      } : null,
      authorityAttempted: problemAuthorityPromise !== null,
    });
    const sceneSelection = selectProductionScene(sceneSelectionInput);
    const selected = withScientificStyleNativeRepresentation(sceneSelection.representation, options.scientificStyle);
    // completion-diagnostics:begin
    run.diagram.completion = sceneSelection.completion;
    // completion-diagnostics:end
    const attempted = sceneSelection.attemptedRepresentation;
    const sceneDocument = selected?.sceneDocument ?? null;
    const renderScene = selected?.renderScene ?? null;
    const figureFamily = selected?.family ?? null;
    run.diagram.primitiveCount = attempted?.renderScene.primitives.length ?? 0;
    run.diagram.declinedUnreadable = Boolean(attempted && !sceneSelection.hasReadableInk && run.diagram.primitiveCount > 0);
    run.diagram.tier = selected?.tier ?? null;
    run.diagram.nonMetric = selected?.nonMetric ?? false;
    run.diagram.figureSource = selected?.figureSource ?? "text_only";
    run.diagram.reason = sceneSelection.reason;
    run.diagram.family = figureFamily;
    run.diagram.validationIssues = attempted?.validationReport.issues.map(retainValidationIssue) ?? [];
    if (attempted && !sceneSelection.sourceAllowed && sceneSelection.hasReadableInk) {
      run.diagram.suppressedFallback = { figureSource: attempted.figureSource, family: attempted.family ?? null };
    }
    // The live hook runs the same step (settleSelectionDegradation), and
    // verify-valid-candidate-parity executes the lines between these markers.
    // settle-selection-degradation:begin
    run.diagram.droppedCandidate = sceneSelection.droppedCandidate;
    const settledDegradation = settleSelectionDegradation({
      earlier: run.diagram.degradationReason ? { reason: run.diagram.degradationReason } : null,
      selection: sceneSelection, candidateCount: result?.candidates.length ?? 0,
    });
    run.diagram.degradationReason = settledDegradation.degradation?.reason ?? null;
    // settle-selection-degradation:end

    run.timings.planMs = Date.now() - plannerStartedAt;
    run.plan = {
      visualRequirement: turnPlan.visualRequirement,
      requiresVisualByStem: questionRequiresVisual(question),
      givens: turnPlan.givens,
      unknowns: turnPlan.unknowns,
      derived: turnPlan.derived.map(({ id, symbol, value: quantityValue, unit }) => ({
        id,
        symbol,
        value: quantityValue,
        unit,
      })),
      qualitativeClaims: turnPlan.qualitativeClaims.map(({ id, expected }) => ({ id, expected })),
      lawIds: turnPlan.lawIds,
      assumptions: turnPlan.assumptions,
    };
    run.solver = problemAuthority
      ? retainSolverEvidence(problemAuthority, question, turnPlan)
      : null;

    let diagramPromptAddon: string | null = null;
    let activeDiagram: VerifiedDiagram | null = null;
    const presentation = renderScene && sceneDocument && "visualDecision" in sceneDocument
      ? buildVerifiedDiagramPresentation(
          sceneDocument,
          renderScene,
          { originalQuestion: question, turnPlan, narrationLanguage: options.narrationLanguage, ...(figureFamily ? { figureFamily } : {}) },
        )
      : null;
    if (presentation && renderScene && sceneDocument && verifiedDiagramHasDrawableInk(presentation.diagram)) {
      activeDiagram = presentation.diagram;
      diagramPromptAddon = presentation.diagram.promptAddon;
      run.diagram.committed = true;
      run.timings.figureCommitMs = Date.now() - startedAt;
      run.diagram.entityIds = sceneDocument.entities.map((entity) => entity.id);
      run.diagram.focusableIds = [
        ...presentation.diagram.anchors.map((anchor) => anchor.id),
        ...(presentation.diagram.groups ?? []).map((group) => group.id),
      ];
      run.diagram.labels = sceneDocument.entities
        .map((entity) => entity.label)
        .filter((label): label is string => typeof label === "string");
      run.diagram.annotations = sceneDocument.annotations
        .map((annotation) => annotation.text)
        .filter((text): text is string => typeof text === "string");
      for (const primitive of renderScene.primitives) {
        if (primitive.kind !== "label" && primitive.kind !== "dimension") continue;
        const text = primitive.text?.trim();
        if (!text) continue;
        run.diagram.renderedLabels.push(text);
        if (!run.diagram.labelByEntity[primitive.entityId]) {
          run.diagram.labelByEntity[primitive.entityId] = text;
        }
      }
      run.diagram.primitiveCount = renderScene.primitives.length;
      run.diagram.assertionCount = sceneDocument.assertions.length;
      const scientificStyle = parseScientificStyleLecture(sceneDocument.source.scientificStyle);
      if (scientificStyle) run.diagram.scientificStyle = scientificStyle;
      const palette = SCIENTIFIC_STYLE_PALETTES.find(item => item.paletteId === scientificStyle?.paletteId);
      run.diagram.svgPurpose = "complete_scene_diagnostic";
      run.diagram.svg = renderSceneSvg(renderScene, {
        ...(palette ? { ink: palette.ink } : {}),
        title: question.slice(0, 110),
        subtitle: `family=${run.diagram.family ?? "?"} tier=${run.diagram.tier ?? "?"} labels=${run.diagram.renderedLabels.join(" | ")}`,
      });
    } else {
      run.diagram.figureSource = "text_only";
    }
    run.diagram.candidateErrorCodes = supplementCandidateErrorCodes({
      committed: run.diagram.committed,
      visualRequirement: turnPlan.visualRequirement,
      primitiveCount: run.diagram.primitiveCount,
      candidateCount: run.diagram.candidateCount ?? 0,
      candidateErrorCodes: run.diagram.candidateErrorCodes,
    });
    run.diagram.emptyCause = classifyDiagramEmptyCause({
      committed: run.diagram.committed,
      visualRequirement: turnPlan.visualRequirement,
      declinedUnreadable: run.diagram.declinedUnreadable,
      primitiveCount: run.diagram.primitiveCount,
      plannerCalls: planning.timings.plannerCalls,
      deadlineRemainingMs: planning.attempts.deadlineRemainingMs,
      candidateCount: result?.candidates.length ?? 0,
      candidateErrorCodes: run.diagram.candidateErrorCodes,
      fallbackSuppressed: run.diagram.suppressedFallback !== null,
      plannerDeclined: run.diagram.plannerDeclined,
    });

    // lesson-figures-arm:begin
    // The live condition itself (uQH anchor lesson-figures-plan): once figure 1
    // drew as a verified scene, each view the plan picked is drawn offline by
    // the fast selector from the reconciled plan. The lab has no doubt or
    // resume turn here, and a DSA lesson is its code lesson. The narration
    // language is the turn's, English unless the lab replays Hinglish (live:
    // narrationLanguageForVoice).
    let laterFigures: ReturnType<typeof laterFigurePromptOf>[] = [];
    if (
      lessonFiguresMayPlan({
        granted: options.lessonFigures === true, doubt: false, resume: false,
        codeLesson: dsaClassification.isDsa, diagramSource: lessonDiagramSourceOf(activeDiagram),
      }) &&
      activeDiagram && presentation
    ) {
      const planned = planLessonFigures({
        lessonQuestion: question, turnPlan, authority: problemAuthority, families: sceneCapabilities.families,
        first: activeDiagram, narrationLanguage: options.narrationLanguage ?? "english",
        deadlineAt: plannerStartedAt + scenePlannerDeadlineMs,
      });
      const views = planned.figures.map((figure) => ({
        id: figure.ask.id, diagram: figure.presentation.diagram, introSegments: figure.presentation.introSegments,
        family: figure.representation.family ?? null,
      }));
      laterFigures = views.map(laterFigurePromptOf);
      run.lessonFigures = {
        asks: lessonFigureAsksOf(turnPlan),
        figures: planned.figures.map((figure) => ({ id: figure.ask.id, view: figure.ask.view, family: figure.representation.family ?? null,
          tier: figure.representation.tier, diagram: figure.presentation.diagram })),
        misses: planned.misses,
      };
    } else if (options.lessonFigures === true) {
      run.lessonFigures = { asks: lessonFigureAsksOf(turnPlan), figures: [], misses: [] };
    }
    // lesson-figures-arm:end

    // The live text only point. A shown picture takes the figure's slot for the
    // prompt and the marker, but every engine field above stays text only.
    let pictureIntro: TutorSegment[] | null = null;
    if (referencePicture) {
      const pictureAction = referencePictureTextOnlyAction({ solverContradiction: solverAuthorityBlocked,
        figureDrawn: activeDiagram !== null, visualRequirement: turnPlan.visualRequirement });
      if (pictureAction.action === "abandon") referencePicture.abandon(pictureAction.reason);
      else {
        const picture = await referencePicture.atTextOnlyPoint(classifiedSubject);
        if (picture) {
          activeDiagram = picture.diagram;
          diagramPromptAddon = picture.diagram.promptAddon;
          pictureIntro = picture.introSegments;
        }
      }
    }

    if (options.figureOnly) {
      options.onPresentation?.({
        diagram: activeDiagram,
        opening: null,
        givens: [],
        intro: pictureIntro ?? presentation?.introSegments ?? [],
      });
      await settleReferencePicture();
      run.timings.totalMs = Date.now() - startedAt;
      return run;
    }

    const teachingPrompt = buildTurnTeachingPrompt({
      question,
      diagramPromptAddon,
      // As live: only a committed figure that is the plan's example names it.
      figureExampleSpecies: activeDiagram ? figureExampleSpeciesOf(sceneDocument) : null,
      turnPlan,
      solverProjection: problemAuthority?.projection ?? null,
      codeLesson: null,
      isDsa: dsaClassification.isDsa,
      familiarity,
      fastMode,
      narrationLanguage: options.narrationLanguage,
      ...(laterFigures.length > 0 ? { laterFigures } : {}),
    });
    run.promptChars = teachingPrompt.systemPrompt.length;
    run.lessonBudget = {
      scope: teachingPrompt.lessonBudget.scope,
      minSteps: teachingPrompt.lessonBudget.minSteps,
      maxSteps: teachingPrompt.lessonBudget.maxSteps,
      boardPages: teachingPrompt.lessonBudget.boardPages,
    };
    run.givenRows = teachingPrompt.givenSegments.flatMap((segment) =>
      (segment.commands ?? (segment.command ? [segment.command] : []))
        .map((command) => command.text)
        .filter((text): text is string => typeof text === "string"),
    );
    options.onPresentation?.({
      diagram: activeDiagram,
      opening: teachingPrompt.openingSegment,
      givens: teachingPrompt.givenSegments,
      intro: pictureIntro ?? presentation?.introSegments ?? [],
    });

    const teachStartedAt = Date.now();
    let fullResponse = "";
    let continueCount = 0;
    let previousChunk = "";
    let reasoningOnlyRetry = false;
    // Mirrors the live hook: only the retry of the turn's first request is a startup retry.
    let startupRetry: "first_content_timeout" | "reasoning_only" | undefined;
    let incomplete = false;
    while (continueCount <= MAX_LLM_CONTINUATIONS) {
      const isContinuation = continueCount > 0 && !reasoningOnlyRetry;
      const streamStartedAt = Date.now();
      const streamResult = await streamLLMResponse({
        systemPrompt: isContinuation
          ? teachingPrompt.continuationPrompt
          : teachingPrompt.systemPrompt,
        userPrompt: isContinuation ? "continue" : question,
        conversationHistory: isContinuation
          ? [{ user: question, assistant: fullResponse }]
          : [],
        proxyUrl: plannerUrl,
        hasAuthoritativePlan: Boolean(
          turnPlan.givens.length > 0 ||
            turnPlan.derived.length > 0 ||
            turnPlan.qualitativeClaims.length > 0 ||
            turnPlan.lawIds.length > 0,
        ),
        fastMode,
        noReasoning: reasoningOnlyRetry,
        startupRetry: reasoningOnlyRetry ? startupRetry : undefined,
        traceId,
        question,
      });
      fullResponse += streamResult.text;
      run.teaching.contentChars += streamResult.streamStats?.contentChars ?? 0;
      run.teaching.reasoningChars += streamResult.streamStats?.reasoningChars ?? 0;
      if (run.teaching.ttftMs === null) {
        run.teaching.ttftMs = streamResult.streamStats?.ttftContentMs ?? null;
        if (run.teaching.ttftMs !== null) run.timings.firstTeachingTokenMs = streamStartedAt - startedAt + run.teaching.ttftMs;
      }

      const reasoningOnlyChunk =
        streamResult.text.trim().length === 0 &&
        (streamResult.streamStats?.reasoningChars ?? 0) > 0;
      if (reasoningOnlyChunk && !reasoningOnlyRetry && continueCount < MAX_LLM_CONTINUATIONS) {
        startupRetry = continueCount === 0
          ? streamResult.streamStats?.firstContentTimedOut ? "first_content_timeout" : "reasoning_only"
          : undefined;
        reasoningOnlyRetry = true;
        continueCount += 1;
        continue;
      }
      reasoningOnlyRetry = false;

      if (!isTeachingResponseIncomplete(streamResult.text, fullResponse, previousChunk)) {
        break;
      }
      previousChunk = streamResult.text;
      continueCount += 1;
      incomplete = continueCount > MAX_LLM_CONTINUATIONS;
    }
    run.teaching.continuations = continueCount;
    run.teaching.incomplete = incomplete;
    // The live turn repairs this same text before the pen and the voice, so
    // the grade is the lesson a student would have heard.
    fullResponse = repairLectureMarkup(fullResponse);
    run.teaching.rawText = fullResponse;
    run.timings.teachMs = Date.now() - teachStartedAt;

    const blocks = stepBlocks(fullResponse);
    const parsedAll = parseDrawingCommands(fullResponse);
    run.teaching.usedStepMarkers = blocks.length > 0;
    run.teaching.steps = blocks.length > 0
      ? blocks.map((block, index) => {
          const parsed = parseDrawingCommands(block);
          return {
            index: index + 1,
            speech: parsed.narration.trim(),
            tags: parsed.commands.map(commandTags),
          };
        })
      // A response can teach perfectly and simply not wrap its steps in [STEP].
      // The live parser emits a segment per tag either way, so the lesson runs;
      // grading it as "no lesson" measured the markup, not the teaching.
      : stepsFromSegments(parsedAll);
    for (const command of parsedAll.commands) {
      if (command.type === "WRITE") {
        run.teaching.writes.push({
          text: command.text ?? "",
          x: command.params[0] ?? null,
          y: command.params[1] ?? null,
        });
      } else if (command.type === "FOCUS") {
        run.teaching.focusIds.push(...focusIdsFromText(command.text));
        // Resolve exactly as the board does, so an "unknown entity" finding
        // means the marker really would have stayed parked.
        if (resolveVerifiedDiagramFocusTargets(command, activeDiagram).length === 0) {
          run.teaching.unresolvedFocusIds.push(...focusIdsFromText(command.text));
        }
      } else if (command.type === "EMPHASIZE") {
        run.teaching.emphasizeTargets.push(command.text ?? "");
      } else if (command.type === "ANNOTATE") {
        run.teaching.annotateTargets.push(command.text ?? "");
        if (resolveVerifiedDiagramFocusTargets(command, activeDiagram).length === 0) {
          run.teaching.unresolvedFocusIds.push(...focusIdsFromText(command.text));
        }
      } else if (!TEACHING_OWNED_TAGS.has(command.type)) {
        run.teaching.forbiddenTags.push(command.type);
      }
    }
  } catch (error) {
    run.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    if (!run.diagram.committed && run.diagram.emptyCause === null) {
      run.diagram.emptyCause = Date.now() - startedAt >= scenePlannerDeadlineMs
        ? "deadline"
        : run.plan?.visualRequirement === "none"
          ? "not_needed"
          : "not_attempted";
    }
  }

  await settleReferencePicture();
  run.timings.totalMs = Date.now() - startedAt;
  return run;
}

/**
 * Rebuild steps from the tag stream for a response with no [STEP] markers.
 *
 * A step is one spoken beat and every tag that follows it, which is exactly
 * how `IncrementalTagParser` hands segments to the board.
 */
function stepsFromSegments(parsed: ReturnType<typeof parseDrawingCommands>): LectureStep[] {
  const steps: LectureStep[] = [];
  for (const segment of parsed.segments) {
    const command = parsed.commands[segment.commandIndex];
    const speech = segment.text.trim();
    if (speech || steps.length === 0) {
      steps.push({ index: steps.length + 1, speech, tags: [] });
    }
    if (command) {
      steps[steps.length - 1].tags.push(commandTags(command));
    }
  }
  return steps.filter((step) => step.speech.length > 0 || step.tags.length > 0);
}
