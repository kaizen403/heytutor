import "./synthesize/independentSourceReplay";
export * from "./types";
export * from "./chemistry/representation";
export * from "./capability/capabilityManifest";
export * from "./document/validation";
export * from "./document/textLimits";
export * from "./document/namedPoints";
export * from "./document/placementIntent";
export * from "./compile/compiler";
export * from "./compile/matrixSourceBinding";
export { validatePvSourceBinding } from "./compile/pvSourceBinding";
export { validateFluidApparatusSourceInputs, fluidApparatusRefusals } from "./compile/fluidApparatusGeometry";
export { buildLinearSourceDocument, readLinearSystemSource } from "./compile/linearRegionSource";
export { blockFlowChain, blockFlowCitedProcesses, blockFlowGroundingIssues, planStatesChain } from "./compile/blockFlowGeometry";
export { validateLinearSourcePlan } from "./compile/linearSourceAgreement";
export * from "./compile/annotationMarks";
export * from "./compile/sceneAnnotations";
export { directedCurveInk, type DirectedCurveInk } from "./compile/directedCurve";
export * from "./contracts/contractsV3";
export { readCartesianEquationLabel } from "./compile/qualitativeLabelTruth";
export * from "./ir/coordinateDistanceSource";
export * from "./ir/pointLineSource";
export * from "./ir/sectionFormulaSource";
export * from "./topology/topology";
export * from "./labels/labelEngine";
export * from "./compile/figureWork";
export * from "./math/expression";
export * from "./ir/problemIR";
export * from "./ir/circuitNetwork";
export * from "./ir/solver";
export * from "./ir/remoteSolver";
export * from "./ir/solverAuthority";
export * from "./ir/statedCircuitAuthority";
export * from "./ir/sourceQuantityAuthority";
export * from "./physics/opticsLaws";
export * from "./physics/sphericalRefractionImage";
export * from "./physics/bohrTransitionAuthority";
export * from "./physics/bohrOrbitAuthority";
export * from "./physics/elasticModulusAuthority";
export * from "./physics/planarInterfaceAuthority";
export * from "./physics/relativeMotionSource";
export * from "./physics/motionPlanAgreement";
export * from "./physics/projectileMeasurementPlan";
export * from "./physics/riverCrossingSource";
export * from "./physics/uniformCircularSource";
export * from "./physics/uniformCircularSourceBinding";
export * from "./archetypes";
export * from "./synthesize/familyClassification";
export * from "./synthesize/sceneDemand";
export * from "./synthesize/visualObligations";
export * from "./synthesize/familyScene";
export * from "./synthesize/sourceMensuration";
export * from "./synthesize/relativeMotionScene";
export * from "./synthesize/uniformCircularFamily";
export * from "./synthesize/dsaFamilies";
export * from "./chemistry";

// DSA code lessons: algorithm traces are the ground truth for the figure.
// The catalog picks a family, the simulator produces real frames, and
// traceToScene compiles each frame with assertions that can actually fail.
export * from "./dsa/trace/types";
export * from "./dsa/algorithmCatalog";
export * from "./dsa/detectAlgorithm";
export * from "./dsa/exampleSlots";
export * from "./dsa/traceToScene";
export * from "./dsa/familyTeaching";
export * from "./completion/completeSceneDocument";

export { prepareVerifiedParts, parseDiagramYieldPolicy, type DiagramYieldPolicy } from "./compile/verifiedParts";
export { CURVE_LABEL_PLACEMENT, documentHasFunctionCurve, isCurveLabelPlacementOnStroke, parseCurveLabelSwitch, withCurveLabelPlacement } from "./compile/curveLabels";
export { curveLabelsNeverWorse, curveLabelsReadAsOwn } from "./compile/labelOwnerTruth";
export { normalizeVerifiedPartsInputs } from "./document/verifiedPartsInputs";
export { validateRepairSurvivorship, validateRepairCandidateSetSurvivorship } from "./compile/repairSurvivorship";
export { deferVerifiedAnswerLabels } from "./compile/answerLabels";
export { prepareVerifiedCircularParts } from "./physics/verifiedCircularParts";

// Native source proof and cosmetic palette composition. Scientific authority
// remains with the complete source/compiler/save checks.
export { compileGeneratedSceneGuide, verifyGeneratedSceneGuide, type GeneratedSceneGuide } from "./compile/generatedSceneGuide";
export { SCIENTIFIC_STYLE_SCHEMA, SCIENTIFIC_STYLE_PALETTES, type ScientificStylePaletteId } from "./compile/generatedSceneStyle";
export { validateAtomicSourceBinding, validateAtomicSceneTruth } from "./physics/atomicSceneAuthority";
export { readEnergyLevelSource } from "./physics/energyLevelSource";
export { validatePublicAtomicSceneAdmission } from "./physics/atomicPublicAdmission";
export { ATOMIC_OPERATORS } from "./compile/atomicGeometry";
export { MECHANICS_OPERATORS } from "./compile/mechanicsGeometry";
export { validateMechanicsSceneSourceBinding, withMechanicsSceneSource } from "./physics/mechanicsSceneAuthority";
export { buildMechanicsTeachingAuthority } from "./physics/mechanicsTeachingAuthority";
export { sourceDirectedDisplayIssues } from "./compile/sourceDirectedDisplay";

export { atomicGeneratedLabelBindings } from "./compile/answerLabels";
export { quantityCalloutRows } from "./compile/compiler";
export { buildAtomicTeachingAuthority } from "./physics/atomicSceneAuthority";
export { validateSubmittedCoulombSceneTruth } from "./physics/sourceCoulombObligation";
export { sourceRequestedViewEligibility } from "./archetypes/requestedViewEligibility";
export { validateSourceObservableUnitObligations } from "./document/sourceObservableUnitObligation";
