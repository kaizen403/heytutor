import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateProblemIR, validatePublicAtomicSceneAdmission, validateAtomicSceneTruth, type SceneDocument, type TurnPlanV3 } from "@heytutor/scene-engine";
import { selectProductionFastRepresentation, selectProductionScene, validateProductionSceneCandidate } from "../../features/tutor-session/lib/scene/productionSceneSelection";
import { restoreVerifiedPresentationFromTurn } from "../../features/tutor-session/lib/scene/restoreVerifiedDiagram";
import { liveSceneSaveFailure } from "../../lib/scene/sceneSaveAdmission";
import { sourceCheckedStoredDocument } from "../../lib/scene/storedSceneSource";
import { canonicalizeTurnSceneMetadata } from "../../lib/scene/turnScenePersistence";

const capture: { question: string; diagram: SceneDocument; turnPlan: TurnPlanV3; problemIR: unknown } = JSON.parse(
  readFileSync(new URL("./fixtures/source-binding-plot-purpose.json", import.meta.url), "utf8"),
);
const { question, diagram, turnPlan } = capture;
const problemIR = capture.problemIR == null ? null : validateProblemIR(capture.problemIR, question).problem;

async function main() {
  const issues = validatePublicAtomicSceneAdmission(diagram, question);
  assert(issues.some(issue => issue.code === "binding_plot_rest_energy_view_mismatch"));
  const valid = validateProductionSceneCandidate({ question, turnPlan, problemIR, candidate: { ...diagram } });
  assert.equal(valid.valid, false);
  const selection = { question, turnPlan, problemIR };
  const fastRepresentation = selectProductionFastRepresentation(selection);
  assert(!fastRepresentation?.sceneDocument.constructions.some(step => step.operator === "function_curve"));
  const final = selectProductionScene({ ...selection, fastRepresentation }).representation;
  assert(!final?.sceneDocument.constructions.some(step => step.operator === "function_curve"));

  const saved = { question, sceneDocument: diagram, visualStatus: "validated" as const, sceneArtifacts: {
    schemaVersion: "scene-artifacts/v3" as const, turnPlan, representationTier: "qualitative_verified" as const,
    nonMetric: true, figureSource: "fast_family" as const, diagramResultStatus: "ready" as const, candidates: [],
  }, segments: [] };
  assert(liveSceneSaveFailure({ document: diagram, question, turnPlan, tier: "qualitative_verified", problemIR }));
  assert.equal((await canonicalizeTurnSceneMetadata(saved)).ok, false);
  assert.equal(sourceCheckedStoredDocument(diagram, saved), null);
  assert.equal(restoreVerifiedPresentationFromTurn(saved), null);
  const forged = structuredClone(diagram);
  delete forged.source.archetype;
  assert(validatePublicAtomicSceneAdmission(forged, question).some(issue => issue.code === "binding_plot_rest_energy_view_mismatch"),
    "the actual observable must still be checked without a provenance tag");

  const generic = structuredClone(forged);
  const curveEntity = generic.entities.find(entity => entity.id === "curve");
  const axesEntity = generic.entities.find(entity => entity.id === "axes");
  assert(curveEntity && axesEntity);
  curveEntity.role = "polyline";
  function hasPurposeMismatch(document: SceneDocument, asked: string) {
    return validatePublicAtomicSceneAdmission(document, asked).some(issue => issue.code === "binding_plot_rest_energy_view_mismatch");
  }
  assert(hasPurposeMismatch(generic, question), "a generic role cannot conceal the visible binding plot");
  const unlabeledCurve = { ...generic, entities: generic.entities.map(entity =>
    entity.id === "curve" ? { ...entity, label: undefined } : entity) };
  assert(hasPurposeMismatch(unlabeledCurve, question), "the owning axes pair identifies the wrong plot");
  const unlabeledAxes = structuredClone(generic);
  delete unlabeledAxes.entities.find(entity => entity.id === "axes")!.label;
  assert(hasPurposeMismatch(unlabeledAxes, question), "a unit-bearing curve label identifies the wrong plot");
  assert(!hasPurposeMismatch({ ...generic, entities: generic.entities.map(entity =>
    entity.id === "curve" ? { ...entity, label: "Total energy (MeV)" }
      : entity.id === "axes" ? { ...entity, label: undefined } : entity) }, question),
    "unrelated energy curves stay outside this guard");

  for (const asked of [
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states. Also plot B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states (not to scale) and B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states, not to scale, and B/A against A.",
    "Explain what the mass defect means. Draw the binding energy per nucleon against mass number.",
    "Do not draw nuclear rest-energy states. Sketch binding energy per nucleon against mass number.",
    "Draw the initial and final rest-energy states. Separately sketch binding energy per nucleon against mass number.",
    "Explain how binding energy is connected to nuclear stability.",
    "She wrote 'Draw rest-energy states' yesterday. Sketch binding energy per nucleon against mass number.",
  ]) {
    const view = { ...diagram, source: { ...diagram.source, question: asked } };
    assert(!validatePublicAtomicSceneAdmission(view, asked).some(issue => issue.code === "binding_plot_rest_energy_view_mismatch"), asked);
  }
  for (const asked of [
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states. Do not plot B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states without B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states without extra labels or B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states without extra labels and B/A against A.",
    "Here B is the total nuclear binding energy and A is the mass number. Draw the initial and final nuclear rest-energy states. Also plot B/A against time.",
    "Draw the initial and final nuclear rest-energy states. Also plot B/A against A.",
    "Draw the separated-nucleon and bound-nucleus rest-energy states with the caption 'Binding energy per nucleon against mass number is a different plot'.",
  ]) assert(hasPurposeMismatch(diagram, asked), asked);
  const underspecified = structuredClone(diagram);
  const plotted = underspecified.constructions.find(step => step.operator === "function_curve");
  assert(plotted);
  underspecified.entities.find(entity => entity.id === plotted.outputs[0])!.role = "polyline";
  delete underspecified.entities.find(entity => entity.id === plotted.outputs[0])!.label;
  delete underspecified.entities.find(entity => entity.id === "axes")!.label;
  for (const phrase of ["binding energy per nucleon", "binding-energy-per-nucleon", "binding‑energy‑per‑nucleon"]) {
    const asked = `Sketch the empirical ${phrase} curve against mass number.`;
    underspecified.source.question = asked;
    assert(validateAtomicSceneTruth(underspecified).some(issue => issue.code === "binding_observable_plot_missing"), phrase);
  }
  console.log("binding plot purpose: captured wrong observable is refused through candidate, selection, save, read and restore");
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
