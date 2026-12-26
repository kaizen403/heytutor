/**
 * Pure production figure decision. Network planning, cache writes, telemetry
 * and presentation stay in the callers; admission and its order live here.
 */
import {
  compileGeneratedSceneGuide, validateTurnPlanV3, validatePlanOwnedSceneTruth, validatePublicAtomicSceneAdmission, validateSubmittedCoulombSceneTruth,
  validateAtomicSourceBinding, validateSourceObservableUnitObligations, sourceRequestedViewEligibility, sourceDirectedDisplayIssues,
  isAtomicTransitionStem, isChemistryStem, readEnergyLevelSource,
  MECHANICS_OPERATORS, validateMechanicsSceneSourceBinding, withMechanicsSceneSource, type GeneratedSceneGuide,
  prepareVerifiedParts, prepareVerifiedCircularParts, normalizeVerifiedPartsInputs, deferVerifiedAnswerLabels, type DiagramYieldPolicy,
  withCurveLabelPlacement,
  curveLabelsNeverWorse,
  documentHasFunctionCurve,
  ARCHETYPES, blockFlowGroundingIssues, compileSceneDocument, completeSceneDocument, detectArchetype, refusedArchetypeLead, isChemistryQuestion, isChemistrySceneFamily, lawOnlyArchetypeLead,
  PLAN_EXAMPLE_PROVENANCE, buildPlanExampleDocument,
  normalizeClaimedClosedRouteGeometry, normalizeClaimedParaxialReflectionGeometry, planStatesChain,
  pruneDeadSceneEntities, pruneUnverifiedSceneAnnotations, displayedSceneQuantityTexts,
  validateMatrixSourceBinding, validatePvSourceBinding, validateSceneQuantityAgreement, validateSceneDocument,
  validateSphericalRefractionImagePlacements, validateTurnPlanSceneProofs, resolveDiagramFailureStatus,
  validateProjectileMeasurementPlan, opticsArchetypeStrictEligibility,
  type FigureSource, type ProblemStructureView, type RenderScene, type SceneDocument,
  type SceneCompletionResult, type TurnPlanV3, type ValidationReport,
  readUniformCircularSource, synthesizeUniformCircularScene, validateUniformCircularSourceInputs,
  validateProblemIR, verifyTurnPlanAgainstSolver,
} from "@heytutor/scene-engine";
import { BLOCK_FLOW_SCENE_REQUEST, inferSceneCapabilities, questionRequiresVisual, withComputedQuantityRoster, type SceneCandidateValidation } from "@heytutor/tutor-core";
import type { VisualNeedDecision } from "@/lib/llm/visualNeedPolicy";
import { liveSceneSaveFailure } from "@/lib/scene/sceneSaveAdmission";
import { shouldAttemptExactScene } from "./diagramGeneration";
import { projectileSpeedLiteralIssues } from "./projectileSpeedLiteral";
import { resolveVisualRequirement } from "./visualRequirement";
import {
  selectFastVerifiedRepresentation, selectVerifiedRepresentationExplained, validateSourceFunctionInventory, type ExactCandidateDecline, type RepresentationSelectionInput, type SelectedRepresentation,
} from "./representationFallback";

/** Lab execution identity: old rounds did not use all production admission guards. */
export const PRODUCTION_SCENE_SELECTION_VERSION = "production-scene-selection/v14-native";

export interface ProductionSceneInput {
  question: string;
  turnPlan: TurnPlanV3;
  problemIR: ProblemStructureView | null;
  sceneCapabilities?: ReturnType<typeof inferSceneCapabilities>;
  /** Omit only when the plan already contains the merged live decision. Null is unavailable, not none. */
  visualNeedDecision?: VisualNeedDecision | null;
  conversationContext?: string;
  /**
   * The caller's subject test for a block diagram, never question words: an
   * accepted plan the planner classified "other", outside code, DSA and doubt
   * lessons, with the rollout flag on. Off or absent behaves exactly as main.
   */
  blockFlowEligible?: boolean;
}

export interface ValidatedSceneCandidate {
  document: SceneDocument;
  renderScene: RenderScene;
  report: ValidationReport;
}

export interface ProductionSceneGate {
  turnPlan: TurnPlanV3;
  sceneCapabilities: ReturnType<typeof inferSceneCapabilities>;
  chemistryLane: boolean;
  shouldPlanExactScene: boolean;
  shouldAttemptLlmScene: boolean;
  families: readonly string[];
  archetypeId: string | null;
  /** The planner was asked for a block diagram and nothing else. */
  blockFlowAdmitted: boolean;
  request: {
    conversationContext: string;
    constructionOperators?: string[];
    proofPredicates?: string[];
    planningGuidance?: string[];
  };
}

/** The live gate, including chemistry exemption and family/archetype/source-program admission. */
export function deriveSceneGate(input: ProductionSceneInput): ProductionSceneGate {
  const { question, problemIR } = input;
  const sourcePlan = withComputedQuantityRoster(input.turnPlan);
  const sceneCapabilities = input.sceneCapabilities ?? inferSceneCapabilities(question, {
    lawIds: input.turnPlan.lawIds, problemIR, turnPlan: input.turnPlan,
  });
  const planningTurnPlan = input.visualNeedDecision === undefined ? sourcePlan : {
    ...sourcePlan,
    visualRequirement: resolveVisualRequirement(input.turnPlan.visualRequirement, input.visualNeedDecision,
      questionRequiresVisual(question), sceneCapabilities.hasSourceProgram === true),
  };
  const chemistryFamilies = sceneCapabilities.families.filter(isChemistrySceneFamily);
  const classifiedAsChemistry = chemistryFamilies.length > 0 || isChemistryQuestion(question);
  let sharedAtomicLevelRequest = false;
  // Orbital-family support also registers classical atomic radiation. A
  // requested hydrogenic energy-level view with no chemistry-specific cue
  // still needs the shared scene search when the deterministic builder
  // cannot represent every requested view.
  if (chemistryFamilies.length === 1 && chemistryFamilies[0] === "chem_orbital" &&
      !isChemistryStem(question) && isAtomicTransitionStem(question)) {
    const energy = readEnergyLevelSource(question);
    sharedAtomicLevelRequest = energy.requested && energy.physical && energy.supported && energy.hydrogenic &&
      !energy.unprovedStates && energy.axis !== null;
  }
  const chemistryLane = classifiedAsChemistry && !sharedAtomicLevelRequest;
  const shouldPlanExactScene = planningTurnPlan.visualRequirement !== "none" && !chemistryLane;
  // The planner request keeps main's archetype choice (prompt guidance and
  // whether to call the planner), so strict is exactly main's request.
  const earlyArchetype = detectArchetype(question, { turnPlan: planningTurnPlan, problemIR, keepLawOnlyLead: true });
  const attemptsToday = shouldAttemptExactScene({
    visualRequirement: planningTurnPlan.visualRequirement,
    chemistryLane, familyCount: sceneCapabilities.families.length,
    hasArchetype: earlyArchetype !== null, hasSourceProgram: sceneCapabilities.hasSourceProgram,
  });
  // A block diagram is asked for only where the planner is never asked today,
  // so every turn that calls it now keeps its exact request, and only for a
  // plan that itself writes a process as a chain of three stops (never stem words).
  const blockFlowAdmitted = input.blockFlowEligible === true && !attemptsToday && shouldPlanExactScene &&
    sceneCapabilities.families.length === 0 && earlyArchetype === null && sceneCapabilities.hasSourceProgram !== true &&
    planStatesChain(planningTurnPlan);
  const shouldAttemptLlmScene = attemptsToday || blockFlowAdmitted;
  const planContext = [
    input.conversationContext,
    `AUTHORITATIVE TURN PLAN V3\n${JSON.stringify(planningTurnPlan)}\nDo not contradict, replace, or independently recalculate these quantities and claims.`,
  ].filter(Boolean).join("\n\n");
  // A score-2 relation cue (for example, "angle between") can admit a planner
  // attempt, but cannot prescribe the catalogue's specific figure roles. Keep
  // numeric-free apparatus hints; slot availability is not role confidence.
  const archetypeSpec = earlyArchetype && earlyArchetype.score >= 3 ? ARCHETYPES[earlyArchetype.id] : null;
  const archetypeGuidance = archetypeSpec ? [
    `Figure: ${archetypeSpec.label}. It must contain entities with roles: ${archetypeSpec.contract.roles.join(", ")}` +
      (archetypeSpec.contract.operators?.length ? `; use ${archetypeSpec.contract.operators.join(", ")}` : "") + ".",
  ] : [];
  // Shared hydrogenic requests still classify as chem_orbital, which otherwise
  // tells the planner to decline every non-graph figure. Keep the physics
  // operators and replace that chemistry-only instruction for this route.
  const chemistryPlannerDecline = /Return visualDecision text_only unless the question is a plotted graph/;
  const sharedAtomicGuidance =
    "Keep the requested orbits and energy levels as distinct views. Draw the Bohr orbits as circles around the nucleus, and draw the separate energy-level view on its own axis.";
  const planningGuidance = sharedAtomicLevelRequest
    ? [...sceneCapabilities.planningGuidance.filter(item => !chemistryPlannerDecline.test(item)), sharedAtomicGuidance]
    : sceneCapabilities.planningGuidance;
  const constructionOperators = sharedAtomicLevelRequest
    ? [...new Set([...sceneCapabilities.constructionOperators, "circle", "axes", "segment"])]
    : sceneCapabilities.constructionOperators;
  return {
    turnPlan: planningTurnPlan, sceneCapabilities, chemistryLane, shouldPlanExactScene,
    shouldAttemptLlmScene, families: sceneCapabilities.families, archetypeId: earlyArchetype?.id ?? null,
    blockFlowAdmitted,
    request: blockFlowAdmitted ? {
      conversationContext: planContext,
      constructionOperators: [...BLOCK_FLOW_SCENE_REQUEST.constructionOperators],
      proofPredicates: [...BLOCK_FLOW_SCENE_REQUEST.proofPredicates],
      planningGuidance: [...BLOCK_FLOW_SCENE_REQUEST.planningGuidance],
    } : {
      conversationContext: planContext,
      ...(sceneCapabilities.families.length > 0 || sceneCapabilities.hasSourceProgram ? {
        constructionOperators,
        proofPredicates: sceneCapabilities.proofPredicates,
        planningGuidance: [...planningGuidance, ...archetypeGuidance],
      } : archetypeGuidance.length > 0 ? { planningGuidance: archetypeGuidance } : {}),
    },
  };
}

export function selectProductionFastRepresentation(input: RepresentationSelectionInput & { nativeSourceFallback?: boolean }): SelectedRepresentation | null {
  const selected = selectFastVerifiedRepresentation(input);
  const turnPlan = validateTurnPlanV3(input.turnPlan, input.question).plan;
  if (!turnPlan) return null;
  if (selected && !liveSceneSaveFailure({
    document: selected.sceneDocument, question: input.question, turnPlan, tier: selected.tier, problemIR: input.problemIR,
  })) return selected;
  return input.nativeSourceFallback ? selectProductionNativeSourceRepresentation(input.question, turnPlan, input.problemIR) : null;
}

export function selectProductionNativeSourceRepresentation(question: string, turnPlan: TurnPlanV3, problemIR?: unknown):
  (SelectedRepresentation & { nativeCaption?: NonNullable<GeneratedSceneGuide["caption"]> }) | null {
  const result = compileGeneratedSceneGuide({ question, turnPlan, problemIR });
  if (!result.ok) return null;
  const document = structuredClone(result.guide.sourceScene.document) as SceneDocument;
  // Native guides also conservatively defer numeric labels omitted from a
  // sparse planner roster. Carry that engine decision into normal lecture
  // presentation/replay; it changes timing, never value or source authority.
  const deferred = result.guide.labelSlots.filter(slot => slot.revealAfter === "teaching_complete").map(slot => slot.primitiveId);
  if (deferred.length) document.source.answerLabelPrimitiveIds = [...new Set([
    ...(Array.isArray(document.source.answerLabelPrimitiveIds) ? document.source.answerLabelPrimitiveIds.filter((id): id is string => typeof id === "string") : []),
    ...deferred,
  ])];
  const checked = validateProductionSceneCandidate({ question, turnPlan, problemIR,
    candidate: document as unknown as Record<string, unknown>, yieldPolicy: "off" });
  if (!checked.valid || !checked.value || checked.value.document.visualDecision.mode !== "scene") return null;
  const tier = result.guide.sourceScene.tier;
  if (liveSceneSaveFailure({ document: checked.value.document, question, turnPlan, tier, problemIR })) return null;
  return { tier, nonMetric: result.guide.sourceScene.nonMetric, sceneDocument: checked.value.document,
    renderScene: checked.value.renderScene, validationReport: checked.value.report, figureSource: "native_source",
    ...(result.guide.caption ? { nativeCaption: result.guide.caption } : {}),
    family: result.guide.sourceScene.family, reason: "Complete original-source proof compiled by native scene operators" };
}

/** Candidate validation order is unchanged: normalize/prune, quantities, source, obligations, compile. */
type ProductionSceneCandidateInput = {
  candidate: Record<string, unknown>; question: string; turnPlan: TurnPlanV3;
  /** Full original source; revalidated by the physical source guards. */
  problemIR?: unknown;
  yieldPolicy?: DiagramYieldPolicy;
  /**
   * `DIAGRAM_CURVE_LABELS`, from begin-turn. True stamps a graph of y = f(x)
   * for placement by its own stroke, false removes any stamp, and absent leaves
   * the candidate's own as it is (completion of an already admitted figure;
   * planner output never carries one).
   */
  curveLabels?: boolean;
  /** As `ProductionSceneInput.blockFlowEligible`; without it any block_flow is refused. */
  blockFlowEligible?: boolean;
};

/**
 * The curve label switch moves labels only on a figure dev already draws: the
 * candidate is validated as dev first, and a figure dev refuses stays refused.
 * If the moved labels would refuse it, or leave out a label dev keeps, dev's result stands.
 */
export function validateProductionSceneCandidate(input: ProductionSceneCandidateInput): SceneCandidateValidation<ValidatedSceneCandidate> {
  if (input.curveLabels !== true) return validateCandidateOnce(input);
  const asDev = validateCandidateOnce({ ...input, curveLabels: false });
  if (!asDev.valid || !asDev.value || !documentHasFunctionCurve(asDev.value.document)) return asDev;
  const onStroke = validateCandidateOnce(input);
  return onStrokeKeepsDevLabels(onStroke, asDev) ? onStroke : asDev;
}

/**
 * Moved labels are kept only if the figure is never worse than dev's: it draws every label dev draws (read from
 * the drawn figures; an omission's path names a slot in a document that shrinks as labels go), and each graph
 * label still reads as its own curve's.
 */
export function onStrokeKeepsDevLabels(
  onStroke: SceneCandidateValidation<ValidatedSceneCandidate>,
  asDev: SceneCandidateValidation<ValidatedSceneCandidate>,
): boolean {
  if (!onStroke.valid || !onStroke.value) return false;
  return curveLabelsNeverWorse({ document: onStroke.value.document, primitives: onStroke.value.renderScene.primitives }, asDev.value?.renderScene.primitives ?? []);
}


function validateCandidateOnce(input: ProductionSceneCandidateInput): SceneCandidateValidation<ValidatedSceneCandidate> {
  // Style is granted by the server from its configured sample after final
  // native admission. A planner/cached candidate cannot supply that grant.
  const rawSource = input.candidate.source;
  if (rawSource && typeof rawSource === "object" && !Array.isArray(rawSource) && "scientificStyle" in rawSource) {
    const source = { ...rawSource } as Record<string, unknown>;
    delete source.scientificStyle;
    input = { ...input, candidate: { ...input.candidate, source } };
  }
  const { question } = input;
  const authoritativePlan = withComputedQuantityRoster(input.turnPlan);
  const submittedTruthIssues = validateSubmittedCoulombSceneTruth(input.candidate, authoritativePlan, question);
  if (submittedTruthIssues.some(issue => issue.severity === "fatal")) return { valid: false, errors: submittedTruthIssues };
  // Source-owned observable claims are audited before pruning/label repair.
  // Otherwise a false extra rate label can vanish while a correct pair remains.
  // Presence is measured again on the final prepared document below; it may
  // legitimately gain source bindings during the existing normalization path.
  const original = validateSceneDocument(input.candidate).document;
  const atomicAdmissionIssues = original ? validatePublicAtomicSceneAdmission(original, question) : [];
  if (atomicAdmissionIssues.length) return { valid: false, errors: atomicAdmissionIssues };
  const sourceObservableTruth = original
    ? validateSourceObservableUnitObligations(original, authoritativePlan, input.problemIR)
      .filter(issue => issue.code !== "source_observable_unit_label_missing") : [];
  if (sourceObservableTruth.length) return { valid: false, errors: sourceObservableTruth };
  // A nuclear caption may be shortened or removed by label preparation. Its
  // submitted physical centre/containment claim must be checked first.
  const submittedOrbitCentres = original ? validatePlanOwnedSceneTruth(original, authoritativePlan, input.problemIR)
    .filter(issue => issue.code === "energy_orbit_centre_unproved" && issue.severity === "fatal") : [];
  if (submittedOrbitCentres.length) return { valid: false, errors: submittedOrbitCentres };


  // A block diagram carries no planner text beyond its grounded boxes: its
  // narration notes and entity titles are dropped, never drawn (a title
  // "Mitosis stages" made cytokinesis read as a stage of mitosis).
  const candidate = input.blockFlowEligible === true && Array.isArray(input.candidate.constructions) &&
    input.candidate.constructions.some((construction) => (construction as { operator?: unknown })?.operator === "block_flow")
    ? {
      ...input.candidate,
      annotations: [],
      entities: Array.isArray(input.candidate.entities)
        ? input.candidate.entities.map((entity) => {
          if (!entity || typeof entity !== "object") return entity;
          const { label: _label, ...rest } = entity as Record<string, unknown>;
          return rest;
        })
        : input.candidate.entities,
    }
    : input.candidate;
  const enabled = input.yieldPolicy === "verified_parts";
  const circular = prepareVerifiedCircularParts(candidate, question, enabled);
  const normalized = normalizeVerifiedPartsInputs(circular.candidate, enabled);
  let validated = validateSceneDocument(pruneDeadSceneEntities(normalized.candidate));
  if (!validated.document) {
    return {
      valid: false,
      errors: validated.report.issues,
    };
  }
  if (input.problemIR != null && validated.document.constructions.some(construction =>
    (MECHANICS_OPERATORS as readonly string[]).includes(construction.operator))) {
    validated.document = withMechanicsSceneSource(validated.document, input.problemIR);
  }
  const mechanicsSourceIssues = validateMechanicsSceneSourceBinding(validated.document, input.problemIR, question, authoritativePlan);
  if (mechanicsSourceIssues.length) return { valid: false, errors: mechanicsSourceIssues };
  // The stamp is the engine's, set here from the switch: a candidate's own is replaced.
  if (input.curveLabels !== undefined) validated.document = withCurveLabelPlacement(validated.document, input.curveLabels);
  const routeNormalized = normalizeClaimedClosedRouteGeometry(
    validated.document,
    authoritativePlan,
  );
  const constraintNormalized = normalizeClaimedParaxialReflectionGeometry(
    routeNormalized,
    authoritativePlan,
  );
  if (constraintNormalized !== validated.document) {
    validated = validateSceneDocument(pruneDeadSceneEntities(
      constraintNormalized as unknown as Record<string, unknown>,
    ));
    if (!validated.document) {
      return {
        valid: false,
        errors: validated.report.issues,
      };
    }
  }
  const annotationPruned = pruneUnverifiedSceneAnnotations(validated.document, authoritativePlan);
  if (annotationPruned !== validated.document) {
    validated = validateSceneDocument(pruneDeadSceneEntities(
      annotationPruned as unknown as Record<string, unknown>,
    ));
    if (!validated.document) {
      return {
        valid: false,
        errors: validated.report.issues,
      };
    }
  }
  // Planner ink must also agree with its own document (figure consistency).
  const prepared = prepareVerifiedParts(validated.document, { enabled, figureConsistency: true });
  const compiledScene = prepared.compiledScene ?? compileSceneDocument(prepared.document, { figureConsistency: true });
  validated.document = enabled ? deferVerifiedAnswerLabels(prepared.document, authoritativePlan, compiledScene.renderScene ?? undefined) : prepared.document;
  const yieldIssues = [...circular.issues, ...normalized.issues, ...prepared.issues];
  // Keep demotions recorded earlier (an omitted unbound axis title) beside the yield ones.
  const earlierDemotions = Array.isArray(validated.document.source.yieldDemotions) ? validated.document.source.yieldDemotions : [];
  if (yieldIssues.length) validated.document = { ...validated.document, source: { ...validated.document.source, yieldDemotions: [...earlierDemotions, ...yieldIssues] } };
  const agreementIssues = validateSceneQuantityAgreement(
    validated.document.quantities,
    authoritativePlan,
    displayedSceneQuantityTexts(validated.document),
  );
  const authorityIssues = [
    ...agreementIssues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      path: issue.path,
      severity: "fatal" as const,
    })),
    // A bare projectile speed or height is read as m/s or m; hold it to the plan (72 km/h is 20, never 72; 80 cm is 0.8).
    ...projectileSpeedLiteralIssues(validated.document, authoritativePlan, question),
    ...validateProjectileMeasurementPlan(validated.document, authoritativePlan),
  ];
  const sourceIssues = [
    ...validateAtomicSourceBinding(validated.document, authoritativePlan),
    ...validateSourceFunctionInventory(validated.document, question),
    ...validateMatrixSourceBinding(validated.document, question, authoritativePlan),
    ...validatePvSourceBinding(validated.document, question, authoritativePlan),
  ];
  const proofIssues = validateTurnPlanSceneProofs(validated.document, authoritativePlan, input.problemIR, question);
  // A literal image point at a plan-derived distance from a refracting
  // surface's vertex must be where the spherical refraction law puts it.
  const refractionImageIssues = validateSphericalRefractionImagePlacements(validated.document, authoritativePlan);
  const hasBlockFlow = validated.document.constructions.some((construction) => construction.operator === "block_flow");
  const blockFlowIssues = !hasBlockFlow ? [] : input.blockFlowEligible === true
    ? blockFlowGroundingIssues(validated.document, authoritativePlan)
    : [{ code: "block_flow_not_admitted", message: "A block diagram is only admitted for a lesson the gate admitted for one.", path: "constructions", severity: "fatal" as const }];

  // Final admission already requires readable ink. Reject the same candidates
  // here so a cheaper unlabelled scene cannot displace a drawable sibling.
  const missingReadableLabel = compiledScene.ok && compiledScene.renderScene &&
    validated.document.visualDecision.mode === "scene" && authoritativePlan.visualRequirement !== "none" &&
    !compiledScene.renderScene.primitives.some((primitive) =>
      (primitive.kind === "label" || primitive.kind === "dimension") &&
      typeof primitive.text === "string" && primitive.text.trim().length > 0);
  const fatalIssues = [
    ...sourceIssues,
    ...authorityIssues,
    ...proofIssues,
    ...sourceDirectedDisplayIssues(validated.document, compiledScene.renderScene ?? null, question),
    ...refractionImageIssues,
    ...blockFlowIssues,
    ...compiledScene.report.issues,
    ...(missingReadableLabel ? [{
      code: "scene_without_readable_label",
      message: "A requested scene must contain readable label or dimension text attached to its geometry.",
      path: "entities",
      severity: "fatal" as const,
    }] : []),
  ].filter((issue) => issue.severity === "fatal");
  if (fatalIssues.length > 0 || !compiledScene.ok || !compiledScene.renderScene) {
    return {
      valid: false,
      errors: fatalIssues.length > 0 ? fatalIssues : compiledScene.report.issues,
    };
  }
  return {
    valid: true,
    errors: [...proofIssues, ...compiledScene.report.issues, ...yieldIssues],
    qualityScore:
      (validated.document.visualDecision.mode === "text_only" &&
      authoritativePlan.visualRequirement !== "none"
        ? authoritativePlan.visualRequirement === "required" ? 100_000 : 10_000
        : 0) +
      compiledScene.report.issues.filter((issue) => issue.severity === "warning").length * 1_000 +
      // Recompilation removes the failed mark, but its omission still reduces
      // quality. Fewer surviving primitives must not reward incomplete repairs.
      yieldIssues.filter((issue) => issue.code === "yield_label_omitted").length * 1_000 +
      compiledScene.report.stats.primitiveCount * 2 +
      compiledScene.report.stats.entityCount +
      compiledScene.report.stats.constructionCount,
    value: {
      document: validated.document,
      renderScene: compiledScene.renderScene,
      report: compiledScene.report,
    },
  };

}

export interface ProductionSceneSelectionInput extends ProductionSceneInput {
  /** Raw planner response, or the validation produced by the shared asynchronous planning callback. */
  candidate?: Record<string, unknown> | null;
  candidateValidation?: SceneCandidateValidation<ValidatedSceneCandidate> | null;
  fastRepresentation?: SelectedRepresentation | null;
  exactFigureSource?: "planner" | "verified_recovery";
  solverAuthorityBlocked?: boolean;
  /** Explicit policy inputs: this pure module never reads rollout/retry settings. */
  requiredRetryEnabled?: boolean;
  /** Additive completion is an explicit final-selection experiment, off by default. */
  completionEnabled?: boolean;
  /** Constructor-law marks are a separate default-off rollout; explicit input wins over the environment. */
  constructorLawsEnabled?: boolean;
  solverAuthority?: unknown;
  policy?: {
    preferPlanner?: boolean;
    allowedFigureSources?: readonly FigureSource[];
    /**
     * Strict only (`strictAdmitsOwningOpticsArchetype`): when the planner's
     * optics figure was dropped because the lens or mirror archetype owns the
     * stem, that archetype may draw as `optics_archetype` under the narrow
     * rule in `strictOpticsArchetypeAdmission`. Off unless set.
     */
    admitOwningOpticsArchetype?: boolean;
    /**
     * Strict only: when the planner left no admitted scene, a verified engine
     * figure the stem owns may draw. Off unless set, so older callers keep
     * suppressing ordinary families.
     */
    admitVerifiedEngineFallback?: boolean;
    /**
     * When the turn plan was rejected, strategy subject stays `other` and
     * ordinary families remain suppressed. A named-apparatus figure the stem
     * itself asks for may still draw. Off unless set.
     */
    admitNamedApparatusWithoutAcceptedPlan?: boolean;
  };
}

function originalProblemIR(input: ProductionSceneSelectionInput): unknown {
  return input.solverAuthority && typeof input.solverAuthority === "object" && "problemIR" in input.solverAuthority
    ? input.solverAuthority.problemIR : input.problemIR;
}

export interface SceneCompletionAdmission {
  adopted: boolean;
  additions: SceneCompletionResult["additions"];
  skipped: SceneCompletionResult["skipped"];
  rejection?: string;
}

export interface ProductionSceneSelection {
  gate: ProductionSceneGate;
  representation: SelectedRepresentation | null;
  /** Diagnostics only: a rejected attempt must never be presented or saved. */
  attemptedRepresentation: SelectedRepresentation | null;
  candidateValidation: SceneCandidateValidation<ValidatedSceneCandidate> | null;
  visualStatus: "validated" | "retry_required" | "text_only";
  reason: string;
  /** Retains the production artifact reason even when a later admission guard declines it. */
  selectionReason: string;
  hasReadableInk: boolean;
  sourceAllowed: boolean;
  saveFailure: string | null;
  completion?: SceneCompletionAdmission;
  /**
   * Set whenever a candidate that passed validation as a scene is not the
   * figure drawn. Null when there was no such candidate or it was drawn.
   */
  droppedCandidate: DroppedSceneCandidate | null;
  /** Set when strict drew the owning optics archetype in place of a dropped planner figure. */
  strictOpticsAdmission?: { admitted: boolean; reason: string };
}

/** The reason code strict records when it draws the owning optics archetype. */
export const STRICT_OPTICS_ARCHETYPE_REASON = "strict_optics_archetype_owner";

/**
 * Strict may draw the engine's own lens or mirror figure only when every one
 * of these holds: the planner figure was dropped by
 * `planner_optics_on_archetype_stem`; the selected figure is that archetype
 * at `exact_verified`; the question alone selects it with u, f and the kind
 * stated there (no stock value) and names exactly one optical element; the
 * plan binds u and the focal length by role, with no other plan length; and
 * the image distance and nature the question states are the figure's. The
 * save check still runs after this and refuses any plan disagreement.
 */
export function strictOpticsArchetypeAdmission(
  selected: SelectedRepresentation,
  question: string,
  exactDecline: { code: string } | null | undefined,
  turnPlan: TurnPlanV3,
): { admitted: boolean; reason: string } {
  if (exactDecline?.code !== "planner_optics_on_archetype_stem") return { admitted: false, reason: "the planner figure was not dropped by the optics archetype rule" };
  if (selected.figureSource !== "archetype") return { admitted: false, reason: `the selected figure is ${selected.figureSource}, not the archetype` };
  if (selected.tier !== "exact_verified") return { admitted: false, reason: `the archetype figure is ${selected.tier}` };
  const owner = detectArchetype(question)?.id;
  if (owner !== selected.sceneDocument.source.archetype) return { admitted: false, reason: "the archetype does not own the stem" };
  const eligibility = opticsArchetypeStrictEligibility(question, selected.sceneDocument, turnPlan);
  return eligibility.eligible ? { admitted: true, reason: `${STRICT_OPTICS_ARCHETYPE_REASON}: ${eligibility.reason}` } : { admitted: false, reason: eligibility.reason };
}

const VERIFIED_ENGINE_FALLBACK_SOURCES = new Set<FigureSource>([
  "family", "archetype", "fast_family", "chemistry_family", "source_grounded",
]);

function lastResortStemOwnsFigure(question: string, family: string | undefined): boolean {
  return (family === undefined || family === "circuit_network")
    && /(?:circuit|resistor|battery|\bohm)/i.test(question);
}

const FAILED_PLAN_NAMED_APPARATUS: ReadonlyArray<readonly [RegExp, ReadonlySet<string>]> = [
  [/(?:inclin)/i, new Set(["incline_body", "pulley_incline", "blocks_contact"])],
  [/(?:pendulum)/i, new Set(["simple_pendulum", "conical_pendulum"])],
  [/(?:parallel[- ]plate)/i, new Set(["parallel_plates"])],
  [/(?:parallel wires)/i, new Set(["parallel_wires"])],
  [/(?:\blens\b|\bmirror\b)/i, new Set(["thin_lens", "spherical_mirror"])],
];

function electronicsDeviceStem(question: string): boolean {
  return /(?:emitter|follower|transistor|op-?amp|mosfet)/i.test(question);
}

/**
 * A rejected plan cannot enable strict, and subject `other` still refuses
 * ordinary families. The stem may still name the apparatus the engine drew.
 */
function namedApparatusWithoutAcceptedPlanAdmission(
  selected: SelectedRepresentation,
  input: ProductionSceneSelectionInput,
  question: string,
  candidate: SceneCandidateValidation<ValidatedSceneCandidate> | null,
): boolean {
  if (input.policy?.admitNamedApparatusWithoutAcceptedPlan !== true) return false;
  if (input.solverAuthorityBlocked) return false;
  if (candidate?.valid === true && candidate.value?.document.visualDecision.mode === "scene") return false;
  if (electronicsDeviceStem(question)) return false;
  const drawn = selected.sceneDocument.source.archetype;
  if ((selected.figureSource === "archetype" || selected.figureSource === "fast_family") && typeof drawn === "string") {
    const owner = detectArchetype(question, { turnPlan: input.turnPlan, problemIR: input.problemIR ?? null })?.id;
    if (owner !== drawn) return false;
    return FAILED_PLAN_NAMED_APPARATUS.some(([cue, ids]) => cue.test(question) && ids.has(drawn));
  }
  return false;
}

/**
 * Strict prefers the planner. When that planner left no admitted scene, a
 * verified family, archetype or named-apparatus schematic may still draw.
 */
function strictVerifiedEngineFallbackAdmission(
  selected: SelectedRepresentation,
  input: ProductionSceneSelectionInput,
  question: string,
  candidate: SceneCandidateValidation<ValidatedSceneCandidate> | null,
): boolean {
  if (input.policy?.admitVerifiedEngineFallback !== true || input.policy.preferPlanner !== true) return false;
  if (input.solverAuthorityBlocked) return false;
  if (candidate?.valid === true && candidate.value?.document.visualDecision.mode === "scene") return false;
  if (VERIFIED_ENGINE_FALLBACK_SOURCES.has(selected.figureSource)) return true;
  return selected.figureSource === "last_resort" && lastResortStemOwnsFigure(question, selected.family);
}

const sameValue = (first: unknown, second: unknown): boolean => JSON.stringify(first) === JSON.stringify(second);

/**
 * A complete source-owned circular state has a stronger boundary than a
 * catalogue archetype. No broad strict fallback is admitted: require the
 * numeric source reader, grounded ProblemIR and verified solver/plan audit,
 * then regenerate the entire operator program and cross production admission
 * without changing its ink. This earns a qualitative display, never exact.
 */
function strictCircularSourceAdmission(
  selected: SelectedRepresentation, input: ProductionSceneSelectionInput, turnPlan: TurnPlanV3,
  candidate: SceneCandidateValidation<ValidatedSceneCandidate> | null,
): boolean {
  if (!input.policy?.preferPlanner || !input.policy.allowedFigureSources?.includes("circular_source") ||
      input.fastRepresentation || input.solverAuthorityBlocked || candidate?.valid !== false ||
      selected.figureSource !== "archetype" || selected.tier !== "qualitative_verified" || !selected.nonMetric) return false;
  const source = readUniformCircularSource(input.question);
  if (source?.status !== "numeric") return false;
  const authority = input.solverAuthority as { problemIR?: unknown; solverResult?: unknown } | null | undefined;
  const problem = validateProblemIR(input.problemIR, input.question).problem;
  if (!problem || !sameValue(authority?.problemIR, input.problemIR) ||
      verifyTurnPlanAgainstSolver(problem, authority?.solverResult, turnPlan, input.question).status !== "verified") return false;
  const fresh = synthesizeUniformCircularScene(input.question, { turnPlan, problemIR: problem });
  if (fresh?.status !== "drawn" || !sameValue(selected.sceneDocument, fresh.scene.document) ||
      validateUniformCircularSourceInputs(selected.sceneDocument, input.question).some(issue => issue.severity === "fatal")) return false;
  // The planner boundary prunes engine labels and disallows independently
  // derived quantities absent from the plan. A source program instead passes
  // the complete-document proofs and the shared save boundary, which
  // independently regenerates those quantities from source by physical role.
  // No submitted fragment or model value can use this path: the entire
  // document above must equal the regenerated program.
  const compiled = compileSceneDocument(selected.sceneDocument, { figureConsistency: true });
  return compiled.ok && !!compiled.renderScene &&
    !validateTurnPlanSceneProofs(selected.sceneDocument, turnPlan).some(issue => issue.severity === "fatal") &&
    liveSceneSaveFailure({ document: selected.sceneDocument, question: input.question, turnPlan, tier: selected.tier }) === null &&
    sameValue(compiled.renderScene.primitives, selected.renderScene.primitives);
}

/** Existing model data is immutable; only the proposal's bounded suffixes may be added. */
function completionRetainsDocument(base: SceneDocument, next: SceneDocument): boolean {
  const appended = new Set(["entities", "constructions", "annotations", "assertions", "requiredEntityIds"]);
  const before: Record<string, unknown> = { ...base }, after: Record<string, unknown> = { ...next };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "revealGroups") continue;
    const original = before[key], proposed = after[key];
    if (appended.has(key)) {
      if (!Array.isArray(original) || !Array.isArray(proposed) || proposed.length < original.length ||
          !original.every((item, index) => sameValue(item, proposed[index]))) return false;
    } else if (!sameValue(original, proposed)) return false;
  }
  const originalIds = new Set(base.entities.map(entity => entity.id));
  const newIds = new Set(next.entities.filter(entity => !originalIds.has(entity.id)).map(entity => entity.id));
  if (next.revealGroups.length < base.revealGroups.length) return false;
  if (!base.revealGroups.every((group, index) => {
    const proposed = next.revealGroups[index];
    if (!proposed) return false;
    const { entityIds, ...metadata } = group;
    const { entityIds: proposedIds, ...proposedMetadata } = proposed;
    return sameValue(metadata, proposedMetadata) && proposedIds.length >= entityIds.length &&
      entityIds.every((id, item) => id === proposedIds[item]) &&
      proposedIds.slice(entityIds.length).every(id => newIds.has(id));
  })) return false;
  return next.revealGroups.slice(base.revealGroups.length).every(group =>
    group.entityIds.every(id => newIds.has(id)));
}

const COMPLETION_PIXEL_EPSILON = 1e-6;

/** Only pixel coordinates may differ by floating-point noise, never authority or layout metadata. */
function sameCompletionInk(first: unknown, second: unknown, path = ""): boolean {
  if (typeof first === "number" && typeof second === "number") {
    if (!Number.isFinite(first) || !Number.isFinite(second)) return false;
    const pixel = /^points\.\d+\.[xy]$/.test(path) || path === "radius" ||
      /^provenance\.label(?:Collision)?Bounds\.(?:x|y|width|height)$/.test(path);
    return pixel ? Math.abs(first - second) <= COMPLETION_PIXEL_EPSILON : first === second;
  }
  if (first === second) return true;
  if (!first || !second || typeof first !== "object" || typeof second !== "object" || Array.isArray(first) !== Array.isArray(second)) return false;
  const before = first as Record<string, unknown>, after = second as Record<string, unknown>;
  const keys = Object.keys(before);
  return keys.length === Object.keys(after).length && keys.every(key => Object.hasOwn(after, key) &&
    sameCompletionInk(before[key], after[key], path ? `${path}.${key}` : key));
}

/** Completion never relocates or replaces an old label, leader, or physical mark. */
function completionRetainsInk(base: RenderScene, next: RenderScene): boolean {
  const proposed = new Map(next.primitives.map(primitive => [primitive.id, primitive]));
  return proposed.size === next.primitives.length && base.primitives.every(primitive => sameCompletionInk(primitive, proposed.get(primitive.id)));
}

/** A native label box has a side only when all four corners strictly agree. */
function completionLabelSide(
  label: RenderScene["primitives"][number],
  boundary: RenderScene["primitives"][number],
): number | null {
  const bounds = label.provenance?.labelBounds;
  if (!bounds || typeof bounds !== "object" || !("x" in bounds) || !("y" in bounds) ||
      !("width" in bounds) || !("height" in bounds) || typeof bounds.x !== "number" ||
      typeof bounds.y !== "number" || typeof bounds.width !== "number" || typeof bounds.height !== "number" ||
      ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
      bounds.width <= 0 || bounds.height <= 0) return null;
  const first = boundary.points[0], second = boundary.points[1];
  if (!first || !second) return null;
  const dx = second.x - first.x, dy = second.y - first.y, length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length <= 1e-6) return null;
  const corners = [
    { x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x, y: bounds.y + bounds.height }, { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ];
  const distances = corners.map(point => (dx * (point.y - first.y) - dy * (point.x - first.x)) / length);
  if (!distances.every(Number.isFinite)) return null;
  return distances.every(distance => distance > 0.5) ? 1 : distances.every(distance => distance < -0.5) ? -1 : 0;
}

/** Relayout may move an old annotation within its side, never across its physical owner. */
function completionAnnotationSideFailure(document: SceneDocument, base: RenderScene, next: RenderScene): string | null {
  for (const annotation of document.annotations) {
    if (annotation.targetIds.length !== 1) continue;
    const target = annotation.targetIds[0]!;
    const old = base.primitives.find(primitive => primitive.id === annotation.id &&
      primitive.kind === "label" && primitive.entityId === target);
    if (!old) continue;
    const boundaries = base.primitives.filter(primitive => primitive.entityId === target &&
      (primitive.kind === "line" || primitive.kind === "ray") && primitive.points.length === 2 &&
      primitive.provenance?.labelLeader !== true);
    for (const boundary of boundaries) {
      const originalSide = completionLabelSide(old, boundary);
      if (!originalSide) continue;
      const current = next.primitives.find(primitive => primitive.id === old.id && primitive.kind === "label" &&
        primitive.entityId === old.entityId && primitive.text === old.text && primitive.groupId === old.groupId);
      if (!current || completionLabelSide(current, boundary) !== originalSide) {
        return `completion moved existing annotation label ${annotation.id} across native owner boundary ${target}`;
      }
    }
  }
  return null;
}

function completionLabelGroup(document: SceneDocument, render: RenderScene, targetId: string): string | null {
  const memberships = document.revealGroups.flatMap(group =>
    group.entityIds.filter(id => id === targetId).map(() => group.id));
  if (memberships.length > 0) return memberships.length === 1 ? memberships[0]! : null;
  const inkGroups = new Set(render.primitives.filter(primitive =>
    primitive.entityId === targetId && primitive.kind !== "label" && primitive.provenance?.labelLeader !== true,
  ).map(primitive => primitive.groupId));
  if (inkGroups.size !== 1) return null;
  const group = [...inkGroups][0]!;
  return document.revealGroups.some(existing => existing.id === group) ? group : null;
}

function hasSingleLabelGroup(document: SceneDocument, entityId: string, expectedGroup: string): boolean {
  const memberships = document.revealGroups.flatMap(group =>
    group.entityIds.filter(id => id === entityId).map(() => group.id));
  return memberships.length === 1 && memberships[0] === expectedGroup;
}

/** The proposal inventory cannot hide extra marks or borrow a source quantity by equal value. */
function completionInventoryFailure(base: SceneDocument, proposal: SceneCompletionResult, plan: TurnPlanV3): string | null {
  const oldIds = new Set([...base.entities, ...base.annotations, ...base.constructions, ...base.quantities, ...base.assertions, ...base.revealGroups].map(item => item.id));
  const entityIds = new Set(proposal.addedEntityIds), annotationIds = new Set(proposal.addedAnnotationIds);
  const additions = new Set(proposal.additions.map(addition => addition.id));
  if (entityIds.size !== proposal.addedEntityIds.length || annotationIds.size !== proposal.addedAnnotationIds.length ||
      additions.size !== proposal.additions.length || additions.size !== entityIds.size + annotationIds.size ||
      [...additions].some(id => oldIds.has(id) || !entityIds.has(id) && !annotationIds.has(id)) ||
      [...entityIds].some(id => annotationIds.has(id))) return "completion has reused, duplicate, or unreported addition ids";
  const entities = proposal.document.entities.slice(base.entities.length), annotations = proposal.document.annotations.slice(base.annotations.length);
  if (entities.length !== entityIds.size || entities.some(entity => !entityIds.has(entity.id)) ||
      annotations.length !== annotationIds.size || annotations.some(annotation => !annotationIds.has(annotation.id))) return "completion inventory does not match appended marks";
  for (const addition of proposal.additions) {
    if (!addition.targetIds.length || new Set(addition.targetIds).size !== addition.targetIds.length ||
        addition.targetIds.some(id => !base.entities.some(entity => entity.id === id)) ||
        new Set(addition.quantityIds).size !== addition.quantityIds.length) return `completion has ambiguous source/owner provenance: ${addition.id}`;
    if (addition.kind === "right_angle") {
      if (annotationIds.has(addition.id) || addition.text !== undefined || addition.quantityIds.length) return `completion has invalid right-angle provenance: ${addition.id}`;
      continue;
    }
    const quantities = addition.kind === "unknown_label" ? plan.unknowns : plan.givens;
    if (!addition.quantityIds.length || addition.quantityIds.some(id => {
      const quantity = quantities.find(quantity => quantity.id === id), scene = base.quantities.find(quantity => quantity.id === id);
      return !quantity || !scene || quantity.symbol !== scene.symbol || quantity.unit !== scene.unit;
    })) return `completion has unproved source quantity ids: ${addition.id}`;
    if (annotationIds.has(addition.id)) {
      const annotation = annotations.find(annotation => annotation.id === addition.id);
      if (!annotation || !sameValue(annotation, { id: addition.id, kind: "label", targetIds: addition.targetIds, text: addition.text, labelMode: "append" }) ||
          addition.targetIds.length !== 1 || typeof addition.text !== "string" || !addition.text.trim()) return `completion append annotation contract failed: ${addition.id}`;
    }
  }
  return null;
}

/** Check placed angle values against the unchanged native arcs, never use pixels to prove a value. */
function completionAnglePlacementFailure(document: SceneDocument, render: RenderScene, proposal: SceneCompletionResult): string | null {
  const distance = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const midpoint = (arc: RenderScene["primitives"][number]): number | null => typeof arc.startAngle === "number" && typeof arc.endAngle === "number"
    ? arc.startAngle + Math.atan2(Math.sin(arc.endAngle - arc.startAngle), Math.cos(arc.endAngle - arc.startAngle)) / 2 : null;
  for (const addition of proposal.additions) {
    if (addition.kind !== "given_angle" || addition.targetIds.length !== 1) continue;
    const target = addition.targetIds[0]!, owner = proposal.addedAnnotationIds.includes(addition.id) ? target : addition.id;
    const arc = render.primitives.find(primitive => primitive.entityId === target && primitive.kind === "arc");
    const label = render.primitives.find(primitive => primitive.entityId === owner && primitive.kind === "label" && primitive.text === addition.text);
    const center = arc?.points[0], point = label?.points[0], middle = arc ? midpoint(arc) : null;
    if (!document.entities.some(entity => entity.id === target && entity.kind === "angle_mark") || !arc || !label || !center || !point || middle === null ||
        Math.hypot(point.x - center.x, point.y - center.y) <= COMPLETION_PIXEL_EPSILON) return `completion angle has no native own-arc placement: ${addition.id}`;
    const direction = Math.atan2(point.y - center.y, point.x - center.x), ownDistance = distance(direction, middle);
    if (render.primitives.some(sibling => {
      if (sibling.kind !== "arc" || sibling.entityId === target || !sibling.points[0]) return false;
      const siblingMiddle = midpoint(sibling);
      return siblingMiddle !== null && Math.hypot(sibling.points[0].x - center.x, sibling.points[0].y - center.y) <= COMPLETION_PIXEL_EPSILON &&
        distance(direction, siblingMiddle) <= ownDistance + 1e-8;
    })) return `completion angle value is nearer another native arc: ${addition.id}`;
  }
  return null;
}

/** A proposal crosses the same admission/save boundary; failures retain the valid selected scene. */
function completeSelectedScene(
  selected: SelectedRepresentation, input: ProductionSceneSelectionInput, turnPlan: TurnPlanV3,
): { selected: SelectedRepresentation; completion: SceneCompletionAdmission } {
  let proposal: SceneCompletionResult | undefined;
  const constructorLawsEnabled = input.constructorLawsEnabled ?? process.env.NEXT_PUBLIC_SCENE_COMPLETION_CONSTRUCTOR_LAWS === "1";
  const rejected = (rejection: string): { selected: SelectedRepresentation; completion: SceneCompletionAdmission } => {
    if (constructorLawsEnabled) {
      // Retry the entire original profile, never a fragment of the rejected
      // extension. Explicit false also bounds this retry when the env is on.
      const original = completeSelectedScene(selected, { ...input, constructorLawsEnabled: false }, turnPlan);
      const targets = [...new Set(proposal?.additions.flatMap(addition => addition.kind === "right_angle" &&
        proposal!.document.constructions.some(construction => construction.outputs.includes(addition.id) &&
          construction.operator === "right_angle_mark" && construction.inputs.incidentLineArms === true)
        ? addition.targetIds : []) ?? [])];
      return { selected: original.selected, completion: {
        adopted: original.completion.adopted,
        additions: original.completion.adopted ? original.completion.additions : [],
        skipped: original.completion.skipped.length < 256
          ? [...original.completion.skipped, { code: "constructor_extension_rejected", ...(targets.length ? { entityIds: targets } : {}) }]
          : original.completion.skipped,
        rejection: `constructor extension rejected; original completion profile retained: ${rejection}${original.completion.rejection
          ? `; original completion rejection: ${original.completion.rejection}` : ""}`,
      } };
    }
    return { selected, completion: {
      adopted: false, additions: proposal?.additions ?? [], skipped: proposal?.skipped ?? [], rejection,
    } };
  };
  try {
    // The proposal may fail or throw. Keep the accepted fallback and all
    // caller-owned authority isolated from that speculative work.
    proposal = completeSceneDocument(structuredClone(selected.sceneDocument), {
      enabled: true, turnPlan: structuredClone(turnPlan),
      constructorLawsEnabled,
      baseRenderScene: structuredClone(selected.renderScene), solverAuthority: structuredClone(input.solverAuthority),
    });
    if (!completionRetainsDocument(selected.sceneDocument, proposal.document)) return rejected("completion changed existing document data");
    if (proposal.additions.length === 0 && proposal.addedEntityIds.length === 0 &&
        proposal.addedAnnotationIds.length === 0) return { selected, completion: {
      adopted: false, additions: [], skipped: proposal.skipped,
    } };
    const inventoryFailure = completionInventoryFailure(selected.sceneDocument, proposal, turnPlan);
    if (inventoryFailure) return rejected(inventoryFailure);
    const annotationIds = new Set(proposal.addedAnnotationIds);
    const labelGroups = new Map<string, string>();
    for (const addition of proposal.additions) {
      if (addition.text === undefined) continue;
      const group = addition.targetIds.length === 1
        ? completionLabelGroup(selected.sceneDocument, selected.renderScene, addition.targetIds[0]!) : null;
      if (!group || labelGroups.has(addition.id) || (!annotationIds.has(addition.id) && !hasSingleLabelGroup(proposal.document, addition.id, group))) {
        return rejected(`completion label has missing or ambiguous owner/reveal scope: ${addition.id}`);
      }
      labelGroups.set(addition.id, group);
    }
    const compiledProposal = compileSceneDocument(proposal.document);
    if (!compiledProposal.ok || !compiledProposal.renderScene) return rejected("completion proposal has no complete native render");
    const admitted = validateProductionSceneCandidate({
      candidate: proposal.document as unknown as Record<string, unknown>, question: input.question, turnPlan,
    });
    if (!admitted.valid || !admitted.value) return rejected(admitted.errors.map(issue => `${issue.code}: ${issue.message}`).join("; "));
    const value = admitted.value;
    if (!completionRetainsDocument(selected.sceneDocument, value.document)) return rejected("completion admission changed existing document information");
    const annotationSideFailure = completionAnnotationSideFailure(selected.sceneDocument, selected.renderScene, value.renderScene);
    if (annotationSideFailure) return rejected(annotationSideFailure);
    if (!completionRetainsInk(selected.renderScene, value.renderScene)) return rejected("completion admission moved or changed existing geometry, label, leader, or layout information");
    const missingIds = [
      ...proposal.addedEntityIds.filter(id => !value.document.entities.some(entity => entity.id === id)),
      ...proposal.addedAnnotationIds.filter(id => !value.document.annotations.some(annotation => annotation.id === id)),
    ];
    if (missingIds.length > 0) return rejected(`completion marks removed by admission: ${missingIds.join(", ")}`);
    const originalInkIds = new Set(selected.renderScene.primitives.map(primitive => primitive.id));
    // A native right-angle mark can make its existing helper vertex visible.
    // It is an operator dependency, not an unreported new point construction.
    const vertexIds = new Set(proposal.additions.flatMap(addition => {
      if (addition.kind !== "right_angle" || addition.targetIds.length !== 2) return [];
      const constructors = proposal!.document.constructions.filter(construction => construction.outputs.includes(addition.id));
      const mark = constructors.length === 1 ? constructors[0] : undefined, vertex = mark?.inputs.vertex;
      const fatal = (predicate: string, ids: string[]) => proposal!.document.assertions.some(assertion => assertion.severity === "fatal" &&
        assertion.predicate === predicate && assertion.expected === true && assertion.entities.length === ids.length && ids.every(id => assertion.entities.includes(id)));
      return mark?.operator === "right_angle_mark" && mark.outputs.length === 1 && typeof vertex === "string" &&
        selected.sceneDocument.entities.some(entity => entity.id === vertex && entity.kind === "point") &&
        fatal("perpendicular", addition.targetIds) && addition.targetIds.every(owner => fatal("on", [vertex, owner])) ? [vertex] : [];
    }));
    if (value.renderScene.primitives.some(primitive => !originalInkIds.has(primitive.id) && !proposal!.addedEntityIds.includes(primitive.entityId) &&
        !proposal!.additions.some(addition => annotationIds.has(addition.id) && primitive.entityId === addition.targetIds[0] &&
          (primitive.id === addition.id || primitive.id === `${addition.id}_leader`)) &&
        !(primitive.kind === "point" && vertexIds.has(primitive.entityId) && compiledProposal.renderScene!.primitives.some(expected => sameCompletionInk(expected, primitive))))) {
      return rejected("completion rendered an unreported mark");
    }
    for (const addition of proposal.additions) {
      const annotation = annotationIds.has(addition.id);
      const owner = annotation ? addition.targetIds[0]! : addition.id;
      const ink = value.renderScene.primitives.filter(primitive => primitive.entityId === owner && (!annotation || primitive.id === addition.id || primitive.id === `${addition.id}_leader`));
      if (addition.text !== undefined) {
        const group = labelGroups.get(addition.id)!;
        const labels = ink.filter(primitive => primitive.kind === "label");
        const constructors = value.document.constructions.filter(construction => construction.outputs.includes(addition.id));
        const expectedInk = compiledProposal.renderScene.primitives.filter(primitive => primitive.entityId === owner &&
          (!annotation || primitive.id === addition.id || primitive.id === `${addition.id}_leader`));
        const annotationSurvived = annotation && sameValue(value.document.annotations.find(candidate => candidate.id === addition.id),
          proposal.document.annotations.find(candidate => candidate.id === addition.id)) && constructors.length === 0 &&
          completionLabelGroup(value.document, value.renderScene, owner) === group;
        const constructorSurvived = !annotation && constructors.length === 1 && constructors[0]!.operator === "label" &&
          addition.targetIds.length === 1 &&
          constructors[0]!.inputs.target === addition.targetIds[0] && constructors[0]!.inputs.text === addition.text &&
          hasSingleLabelGroup(value.document, addition.id, group);
        if ((!annotationSurvived && !constructorSurvived) || addition.targetIds.length !== 1 ||
            labels.length !== 1 || labels.some(primitive => primitive.text !== addition.text || primitive.groupId !== group || annotation && primitive.id !== addition.id) ||
            expectedInk.length !== ink.length || expectedInk.some(expected => !ink.some(actual => sameCompletionInk(expected, actual)))) {
          return rejected(`completion label/owner did not survive: ${addition.id}`);
        }
      } else if (!ink.some(primitive => primitive.kind !== "label")) return rejected(`completion geometry did not survive: ${addition.id}`);
    }
    const anglePlacementFailure = completionAnglePlacementFailure(value.document, value.renderScene, proposal);
    if (anglePlacementFailure) return rejected(anglePlacementFailure);
    const saveFailure = liveSceneSaveFailure({
      document: value.document, question: input.question, turnPlan, tier: selected.tier,
    });
    if (saveFailure) return rejected(saveFailure);
    return { selected: { ...selected, sceneDocument: value.document, renderScene: value.renderScene,
      validationReport: value.report }, completion: { adopted: true, additions: proposal.additions, skipped: proposal.skipped } };
  } catch (error) {
    return rejected(error instanceof Error ? error.message : String(error));
  }
}

export interface DroppedSceneCandidate extends ExactCandidateDecline {
  /** The figure drawn instead, or null when the turn draws none. */
  replacedBy: FigureSource | null;
}

/** Issue code saved with every valid candidate that selection did not draw. */
export const VALID_CANDIDATE_DROPPED = "valid_candidate_dropped";

/**
 * The degradation a dropped valid candidate leaves on the turn. A policy that
 * draws another verified figure instead (a fast or source-computed figure)
 * records nothing; every other drop is a check the per-candidate validator
 * does not apply, so it is saved, shown on the admin fails page and reported.
 */
export function validCandidateDropDegradation(
  selection: Pick<ProductionSceneSelection, "droppedCandidate">,
  candidateCount: number,
): ValidCandidateDropDegradation | null {
  const dropped = selection.droppedCandidate;
  if (!dropped || (dropped.preferred && dropped.replacedBy !== null)) return null;
  return {
    attemptedTier: "exact_verified",
    reason: VALID_CANDIDATE_DROPPED,
    issueCodes: [VALID_CANDIDATE_DROPPED, dropped.code],
    candidateCount,
  };
}

export interface ValidCandidateDropDegradation {
  attemptedTier: "exact_verified";
  reason: typeof VALID_CANDIDATE_DROPPED;
  issueCodes: string[];
  candidateCount: number;
}

/**
 * The degradation a turn keeps after final selection. The live hook and the
 * lab both call this, so the two cannot record different outcomes for the
 * same selection. A degradation recorded before selection (planner
 * unavailable, invalid candidates, a solver contradiction) stands; otherwise a
 * dropped valid candidate leaves its own. `reportedDrop` is set only when the
 * drop's degradation is the one kept, so the caller traces and reports exactly
 * what is saved.
 */
export function settleSelectionDegradation<Earlier extends { reason: string }>(input: {
  earlier: Earlier | null | undefined;
  selection: Pick<ProductionSceneSelection, "droppedCandidate">;
  candidateCount: number;
}): { degradation: Earlier | ValidCandidateDropDegradation | null; reportedDrop: DroppedSceneCandidate | null } {
  if (input.earlier) return { degradation: input.earlier, reportedDrop: null };
  const dropped = validCandidateDropDegradation(input.selection, input.candidateCount);
  return dropped
    ? { degradation: dropped, reportedDrop: input.selection.droppedCandidate }
    : { degradation: null, reportedDrop: null };
}

/**
 * The one figure a law only lead may still draw (#303). The plan's laws
 * ("orbital hybridisation model", "LCAO") can lead an archetype a topic ask
 * never names; that archetype, a planner figure and every other family stay
 * refused. A chemistry topic ask that names no species may still show the
 * plan's own example, and only the figure the plan example path built and
 * checked: provenance `plan_example`, and the same species regenerated here
 * from the question and the plan by the same reader, topic and claim checks,
 * and the graph the save admission regenerates from them.
 */
export function lawOnlyLeadExemptExample(selected: SelectedRepresentation, question: string, turnPlan: TurnPlanV3): boolean {
  const source = selected.sceneDocument.source;
  if (source.figureProvenance !== PLAN_EXAMPLE_PROVENANCE || selected.tier !== "qualitative_verified") return false;
  const rebuilt = buildPlanExampleDocument(question, turnPlan);
  return rebuilt.status === "built" && rebuilt.family === selected.family &&
    typeof source.exampleSpecies === "string" && rebuilt.document.source.exampleSpecies === source.exampleSpecies &&
    liveSceneSaveFailure({ document: selected.sceneDocument, question, turnPlan, tier: selected.tier }) === null;
}

/**
 * One live/lab final decision: effective visual need → validated exact/fallback
 * selection → readable ink → source policy → exact obligations/save admission
 * → solver-blocked commit. Invalid or rejected candidates never become output geometry.
 */
export function selectProductionScene(input: ProductionSceneSelectionInput): ProductionSceneSelection {
  const gate = deriveSceneGate(input);
  const { question } = input;
  const turnPlan = gate.turnPlan;
  // A drop is only meaningful for a candidate that validated as a scene. A
  // solver contradiction already records its own degradation.
  const validScene = (validation: SceneCandidateValidation<ValidatedSceneCandidate> | null | undefined) =>
    !input.solverAuthorityBlocked && validation?.valid === true && validation.value?.document.visualDecision.mode === "scene";
  const empty = (
    reason: string,
    visualStatus: ProductionSceneSelection["visualStatus"],
    droppedCandidate: DroppedSceneCandidate | null = null,
  ): ProductionSceneSelection => ({
    gate, representation: null, attemptedRepresentation: null, candidateValidation: null,
    visualStatus, reason, selectionReason: reason, hasReadableInk: false, sourceAllowed: true, saveFailure: null,
    droppedCandidate,
  });
  let candidateValidation: SceneCandidateValidation<ValidatedSceneCandidate> | null = input.candidateValidation ?? null;
  try {
    // Preserve the live no-figure guard, not just the planner's vote.
    if (turnPlan.visualRequirement === "none" && !questionRequiresVisual(question)) {
      return empty("the question asks for no figure", "text_only", validScene(candidateValidation)
        ? { code: "no_figure_asked", reason: "the question asks for no figure", preferred: true, replacedBy: null }
        : null);
    }
    const problemIR = originalProblemIR(input);
    // An unrelated catalogue law hint cannot replace a complete native source
    // proof. Rebuild here instead of trusting a serialized provenance tag,
    // caller render scene, tier or claimed successful fast admission.
    const nativeFast = input.fastRepresentation?.figureSource === "native_source"
      ? selectProductionNativeSourceRepresentation(question, turnPlan, problemIR) : null;
    const retainedNativeFast = nativeFast && input.fastRepresentation &&
      nativeFast.tier === input.fastRepresentation.tier && nativeFast.nonMetric === input.fastRepresentation.nonMetric &&
      sameValue(nativeFast.sceneDocument, input.fastRepresentation.sceneDocument) &&
      sameValue(nativeFast.renderScene, input.fastRepresentation.renderScene) ? nativeFast : null;
    if (input.fastRepresentation?.figureSource === "native_source" && !retainedNativeFast) {
      const status = resolveDiagramFailureStatus({ visualRequirement: turnPlan.visualRequirement,
        requiredRetryEnabled: input.requiredRetryEnabled ?? true });
      return empty("native source candidate differs from complete source replay", status === "retry_required" ? "retry_required" : "text_only");
    }
    const cachedDocument = input.candidateValidation?.value?.document;
    const cachedMechanics = cachedDocument?.constructions.some(construction =>
      (MECHANICS_OPERATORS as readonly string[]).includes(construction.operator));
    const finalCandidate = input.candidate ?? (cachedMechanics ? cachedDocument : undefined);
    candidateValidation = finalCandidate
      ? validateProductionSceneCandidate({ candidate: finalCandidate as unknown as Record<string, unknown>, question, turnPlan, problemIR, blockFlowEligible: input.blockFlowEligible })
      : input.candidateValidation ?? null;
    // On the current lane a stem matched only through its plan's laws draws
    // nothing, planner candidate included: with that match refused, the next
    // archetype, a family or an unchecked planner figure took the turn (a
    // spring for an air bubble, a floating image point inside a glass sphere).
    // Strict, which prefers the planner, is unchanged. The one exemption is a
    // checked plan example (`lawOnlyLeadExemptExample`): the planner candidate
    // is never offered, and any other selected figure still declines here.
    const lawOnlyLead = !input.policy?.preferPlanner && lawOnlyArchetypeLead(question, { turnPlan, problemIR: input.problemIR ?? null });
    const lawLead = lawOnlyLead ? detectArchetype(question, { turnPlan, problemIR: input.problemIR ?? null, keepLawOnlyLead: true }) : null;
    const requestedView = lawLead && validScene(candidateValidation) && candidateValidation?.value && !input.fastRepresentation
      ? sourceRequestedViewEligibility({ question, plan: turnPlan, document: candidateValidation.value.document, lawArchetype: lawLead.id, problemIR }) : null;
    const lawOnlyReason = "the stem matched an archetype only through its plan's laws";
    const lawOnlyDecline = (reason = lawOnlyReason, code: "law_only_archetype_lead" | "refused_archetype_lead" = "law_only_archetype_lead") => {
      const leadStatus = resolveDiagramFailureStatus({
        visualRequirement: questionRequiresVisual(question) ? "required" : turnPlan.visualRequirement,
        requiredRetryEnabled: input.requiredRetryEnabled ?? true,
      });
      return empty(reason, leadStatus === "retry_required" ? "retry_required" : "text_only",
        validScene(candidateValidation) ? { code, reason, preferred: false, replacedBy: null } : null);
    };
    if (lawOnlyLead && !requestedView && !retainedNativeFast && buildPlanExampleDocument(question, turnPlan).status !== "built") return lawOnlyDecline();
    // A refused lead declines the same way: once the family refuses, a planner
    // candidate is no longer outranked and would take the turn. Strict is unchanged.
    if (!input.policy?.preferPlanner && refusedArchetypeLead(question, { turnPlan, problemIR: input.problemIR ?? null })) {
      return lawOnlyDecline("the stem's leading archetype refuses this question", "refused_archetype_lead");
    }
    const value = (!lawOnlyLead || requestedView) && validScene(candidateValidation) && gate.shouldPlanExactScene ? candidateValidation?.value : undefined;
    const fallbackCapabilities = inferSceneCapabilities(question, {
      lawIds: turnPlan.lawIds, problemIR: input.problemIR, turnPlan,
    });
    const explained = input.fastRepresentation ? null : selectVerifiedRepresentationExplained({
      question, turnPlan, problemIR: input.problemIR,
      families: fallbackCapabilities.families.length > 0 ? fallbackCapabilities.families : gate.families,
      preferPlanner: input.policy?.preferPlanner,
      exact: value && value.document.visualDecision.mode === "scene" ? {
        sceneDocument: value.document, renderScene: value.renderScene, validationReport: value.report,
      } : null,
      exactFigureSource: input.exactFigureSource ?? "planner",
    });
    let selected = retainedNativeFast ?? input.fastRepresentation ?? explained!.selected;
    const retainedRequestedView = requestedView && !input.fastRepresentation && !explained?.exactDecline &&
      selected.figureSource === (input.exactFigureSource ?? "planner") && requestedView.ownerIds.every(id => selected.sceneDocument.requiredEntityIds.includes(id));
    if (lawOnlyLead && !retainedRequestedView && !retainedNativeFast && !lawOnlyLeadExemptExample(selected, question, turnPlan)) return lawOnlyDecline();
    const selectedHasInk = selected.renderScene.primitives.some((primitive) =>
      (primitive.kind === "label" || primitive.kind === "dimension") &&
      typeof primitive.text === "string" && primitive.text.trim().length > 0);
    // A caller cannot claim source-program provenance on arbitrary fast ink.
    // Only the regeneration and audit below can produce circular_source.
    const policySourceAllowed = selected.figureSource !== "circular_source" && (input.policy?.allowedFigureSources === undefined ||
      input.policy.allowedFigureSources.includes(selected.figureSource));
    const strictOpticsAdmission = !policySourceAllowed && input.policy?.admitOwningOpticsArchetype === true && !input.fastRepresentation
      ? strictOpticsArchetypeAdmission(selected, question, explained?.exactDecline, turnPlan) : undefined;
    if (strictOpticsAdmission?.admitted) {
      selected = { ...selected, figureSource: "optics_archetype", reason: `${strictOpticsAdmission.reason}; ${selected.reason}` };
    }
    const circularSourceAdmitted = !policySourceAllowed && strictCircularSourceAdmission(selected, input, turnPlan, candidateValidation);
    if (circularSourceAdmitted) selected = {
      ...selected, figureSource: "circular_source",
      reason: `complete circular source program regenerated with verified ProblemIR/solver authority; ${selected.reason}`,
    };
    const engineFallbackAdmitted = !policySourceAllowed && strictOpticsAdmission?.admitted !== true && !circularSourceAdmitted
      && strictVerifiedEngineFallbackAdmission(selected, input, question, candidateValidation);
    if (engineFallbackAdmitted) {
      selected = { ...selected, reason: `planner left no admitted scene; verified engine fallback; ${selected.reason}` };
    }
    const namedApparatusAdmitted = !policySourceAllowed && strictOpticsAdmission?.admitted !== true && !circularSourceAdmitted
      && !engineFallbackAdmitted
      && namedApparatusWithoutAcceptedPlanAdmission(selected, input, question, candidateValidation);
    if (namedApparatusAdmitted) {
      selected = { ...selected, reason: `turn plan was not accepted; named apparatus figure; ${selected.reason}` };
    }
    const selectedSourceAllowed = policySourceAllowed || strictOpticsAdmission?.admitted === true || circularSourceAdmitted
      || engineFallbackAdmitted || namedApparatusAdmitted;
    const saveFailure = selectedHasInk && selectedSourceAllowed && selected.sceneDocument.visualDecision.mode === "scene"
      ? liveSceneSaveFailure({ document: selected.sceneDocument, question, turnPlan, tier: selected.tier, problemIR }) : null;
    const selectedIsDrawable = !input.solverAuthorityBlocked && selectedHasInk && selectedSourceAllowed && !saveFailure &&
      selected.sceneDocument.visualDecision.mode === "scene";
    let completion: SceneCompletionAdmission | undefined;
    if (selectedIsDrawable && input.completionEnabled === true) {
      const completed = completeSelectedScene(selected, input, turnPlan);
      selected = completed.selected;
      completion = completed.completion;
    }
    const failureStatus = resolveDiagramFailureStatus({
      visualRequirement: turnPlan.visualRequirement, requiredRetryEnabled: input.requiredRetryEnabled ?? true,
    });
    const selectionReason = selectedSourceAllowed ? selected.reason : `strict strategy suppressed ${selected.figureSource}`;
    const reason = selectedIsDrawable ? selectionReason : input.solverAuthorityBlocked ? "solver_contradiction"
      : !selectedSourceAllowed ? selectionReason : saveFailure ?? (
        selected.sceneDocument.visualDecision.mode === "scene" && !selectedHasInk
          ? "representation carries no readable label" : selected.reason);
    const replacedBy = selectedIsDrawable ? selected.figureSource : null;
    // The exact branch may redeclare the earned tier on a copy, so the drawn
    // candidate is recognised by its provenance, not by object identity.
    const candidateDrawn = selectedIsDrawable && value !== undefined && !input.fastRepresentation &&
      !explained?.exactDecline && selected.figureSource === (input.exactFigureSource ?? "planner");
    // Every way a valid scene candidate can leave the board names itself.
    const decline: ExactCandidateDecline | null = !validScene(candidateValidation) || candidateDrawn ? null
      : lawOnlyLead ? { code: "law_only_archetype_lead", reason: lawOnlyReason, preferred: false }
      : !gate.shouldPlanExactScene ? { code: "exact_scene_not_admitted", reason: "the gate does not admit an exact scene for this question", preferred: false }
        : input.fastRepresentation ? { code: "fast_figure_preferred", reason: "a fast verified figure was selected first", preferred: true }
          : explained?.exactDecline ?? (saveFailure ? { code: "save_admission_refused", reason: saveFailure, preferred: false }
            : !selectedSourceAllowed ? { code: "source_policy_suppressed", reason: selectionReason, preferred: false }
              : { code: "exact_not_drawable", reason, preferred: false });
    return {
      gate, representation: selectedIsDrawable ? selected : null, attemptedRepresentation: selected,
      candidateValidation, visualStatus: selectedIsDrawable ? "validated" : failureStatus === "retry_required" ? "retry_required" : "text_only",
      reason, selectionReason, hasReadableInk: selectedHasInk, sourceAllowed: selectedSourceAllowed, saveFailure,
      droppedCandidate: decline ? { ...decline, replacedBy } : null,
      ...(completion ? { completion } : {}),
      ...(strictOpticsAdmission ? { strictOpticsAdmission } : {}),
    };
  } catch (error) {
    // The pre-existing exception path records required failures regardless of retry opt-out.
    const message = error instanceof Error ? error.message : String(error);
    return empty(message,
      turnPlan.visualRequirement === "required" || questionRequiresVisual(question) ? "retry_required" : "text_only",
      validScene(candidateValidation) ? { code: "selection_error", reason: message, preferred: false, replacedBy: null } : null);
  }
}
