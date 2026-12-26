/**
 * Production maths/physics lessons run the strict strategy. When the planner
 * leaves no admitted scene, a verified engine figure that the stem owns must
 * still draw. A unit impulse is a spike, not a collision. An unnamed ionic
 * versus covalent lesson draws the bonding comparison, not a guessed salt.
 *
 * No model or network calls.
 */
import assert from "node:assert/strict";
import {
  FIGURE_SOURCES, inferChemistryFamilies, synthesizeFamilyScene,
  type TurnPlanV3,
} from "@heytutor/scene-engine";
import { inferSceneCapabilities } from "@heytutor/tutor-core";
import { selectProductionScene } from "../../features/tutor-session/lib/scene/productionSceneSelection";
import {
  decideDiagramStrategy, diagramStrategyAllowsFigureSource, strictAdmitsOwningOpticsArchetype,
} from "../../features/tutor-session/lib/scene/diagramStrategy";

const planFor = (question: string): TurnPlanV3 => ({
  schemaVersion: "turn-plan/v3", question, visualRequirement: "required",
  givens: [], unknowns: [], derived: [], qualitativeClaims: [], lawIds: [], assumptions: [],
});

function labels(scene: { renderScene: { primitives: Array<{ kind: string; text?: string }> } }): string[] {
  return scene.renderScene.primitives.flatMap((primitive) =>
    (primitive.kind === "label" || primitive.kind === "dimension") && primitive.text?.trim()
      ? [primitive.text.trim()] : []);
}

function strictPolicy(subject: "maths" | "physics" | "chemistry", chemistryLane = false) {
  const decision = decideDiagramStrategy({
    assignedStrategy: "strict", chemistryLane, codeLesson: false, dsa: false, doubt: false,
    subject, strictSubjects: ["maths", "physics"], opticsArchetypeInStrict: true,
  });
  return {
    decision,
    policy: {
      preferPlanner: decision.strategy === "strict",
      allowedFigureSources: FIGURE_SOURCES.filter((source) => diagramStrategyAllowsFigureSource(decision, source)),
      admitOwningOpticsArchetype: strictAdmitsOwningOpticsArchetype(decision),
      admitVerifiedEngineFallback: decision.strategy === "strict",
    },
  };
}

function select(question: string, subject: "maths" | "physics" | "chemistry", chemistryLane = false) {
  const turnPlan = planFor(question);
  const sceneCapabilities = inferSceneCapabilities(question, { turnPlan });
  const { policy } = strictPolicy(subject, chemistryLane);
  return selectProductionScene({
    question, turnPlan, problemIR: null, sceneCapabilities, requiredRetryEnabled: true, policy,
  });
}

const impulse = "Unit Impulse Function؟؟";
assert.equal(inferSceneCapabilities(impulse, { turnPlan: planFor(impulse) }).families.includes("contact_body"), false,
  "a unit impulse is not a collision");
assert.equal(inferSceneCapabilities(impulse, { turnPlan: planFor(impulse) }).families.includes("analytic_curve"), true,
  "a unit impulse is a graph");
const impulseFamily = synthesizeFamilyScene({ question: impulse, families: ["analytic_curve"] });
assert(impulseFamily, "the unit impulse graph compiles");
assert.equal(labels(impulseFamily).some((text) => /A|B|u|v/.test(text) && text.length === 1), false,
  "the impulse graph does not reuse collision labels");
assert(labels(impulseFamily).some((text) => /impulse|δ|delta/i.test(text)),
  "the impulse graph names the impulse");
const collision = "A bat hits a ball and the impulse changes its momentum.";
assert.equal(inferSceneCapabilities(collision, { turnPlan: planFor(collision) }).families.includes("contact_body"), true,
  "a collision impulse stays a contact figure");

const impulseSelected = select(impulse, "maths");
assert(impulseSelected.representation, impulseSelected.reason);
assert.notEqual(impulseSelected.representation.family, "contact_body");
assert(labels(impulseSelected.representation).some((text) => /impulse|δ|delta/i.test(text)));

const incline = "(Diagram showing a box being pushed up an inclined plane of length L, height h, and angle of inclination theta)";
const inclineCurrent = selectProductionScene({
  question: incline, turnPlan: planFor(incline), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(incline, { turnPlan: planFor(incline) }),
});
assert(inclineCurrent.representation, "the current lane already draws the incline");
const inclineStrictOff = selectProductionScene({
  question: incline, turnPlan: planFor(incline), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(incline, { turnPlan: planFor(incline) }),
  policy: { preferPlanner: true, allowedFigureSources: ["planner", "verified_recovery", "linear_source", "circular_source", "text_only"] },
});
assert.equal(inclineStrictOff.representation, null, "without the fallback switch strict still suppresses the incline");
const inclineStrict = select(incline, "physics");
assert(inclineStrict.representation, inclineStrict.reason);
assert.equal(inclineStrict.representation.figureSource === "archetype" || inclineStrict.representation.figureSource === "family"
  || inclineStrict.representation.figureSource === "fast_family", true);

const circuit = "Discus the electric circuit";
const circuitStrict = select(circuit, "physics");
assert(circuitStrict.representation, circuitStrict.reason);
assert.equal(circuitStrict.representation.family, "circuit_network");
assert(labels(circuitStrict.representation).some((text) => /^R\d/.test(text)),
  "the bare circuit lesson draws a named resistor network");

const bonding = "Explain crystal of ionic bond, covalent bond";
assert.deepEqual(inferChemistryFamilies(bonding), ["chem_lewis"]);
const bondingFamily = synthesizeFamilyScene({ question: bonding, families: ["chem_lewis"] });
assert(bondingFamily, "unnamed ionic and covalent bonding draws a comparison");
assert(labels(bondingFamily).some((text) => /ionic/i.test(text)));
assert(labels(bondingFamily).some((text) => /covalent/i.test(text)));
assert.equal(labels(bondingFamily).some((text) => text === "Na" || text === "NaCl"), false,
  "the comparison does not invent NaCl");
const bondingSelected = select(bonding, "chemistry", true);
assert(bondingSelected.representation, bondingSelected.reason);

const nacl = "Show the electron transfer in the formation of the ionic bond in NaCl.";
const naclFamily = synthesizeFamilyScene({ question: nacl, families: ["chem_lewis"] });
assert(naclFamily);
assert(labels(naclFamily).includes("Na"));

const failedPlanIncline = `(Diagram showing a box being pushed up an inclined plane of length L, height h, and angle of inclination theta)
A force is used to push a box of mass m up the slope of an inclined plane with constant velocity, as shown in the figure below.`;
const otherDecision = decideDiagramStrategy({
  assignedStrategy: "current", chemistryLane: false, codeLesson: false, dsa: false, doubt: false,
  subject: "other", strictSubjects: ["maths", "physics"], opticsArchetypeInStrict: true,
});
const otherPolicy = {
  preferPlanner: false,
  allowedFigureSources: FIGURE_SOURCES.filter((source) => diagramStrategyAllowsFigureSource(otherDecision, source)),
};
const failedPlanInclineOff = selectProductionScene({
  question: failedPlanIncline, turnPlan: planFor(failedPlanIncline), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(failedPlanIncline, { turnPlan: planFor(failedPlanIncline) }),
  policy: otherPolicy,
});
assert.equal(failedPlanInclineOff.representation, null, "an accepted other-subject plan still suppresses the incline");
const failedPlanInclineOn = selectProductionScene({
  question: failedPlanIncline, turnPlan: planFor(failedPlanIncline), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(failedPlanIncline, { turnPlan: planFor(failedPlanIncline) }),
  policy: { ...otherPolicy, admitNamedApparatusWithoutAcceptedPlan: true },
});
assert(failedPlanInclineOn.representation, failedPlanInclineOn.reason);
assert.equal(failedPlanInclineOn.representation.sceneDocument.source.archetype, "blocks_contact");

const gauss = "A closed cubical surface encloses a point charge away from its centre. Draw the field.";
const gaussOn = selectProductionScene({
  question: gauss, turnPlan: planFor(gauss), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(gauss, { turnPlan: planFor(gauss) }),
  policy: { ...otherPolicy, admitNamedApparatusWithoutAcceptedPlan: true },
});
assert.equal(gaussOn.representation, null, "a failed-plan other-subject Gauss lesson still draws no two-charge figure");

const kirchhoff = "Using Kirchhoff's laws, explain current in each branch of a circuit with two batteries.";
const kirchhoffOn = selectProductionScene({
  question: kirchhoff, turnPlan: planFor(kirchhoff), problemIR: null,
  sceneCapabilities: inferSceneCapabilities(kirchhoff, { turnPlan: planFor(kirchhoff) }),
  policy: { ...otherPolicy, admitNamedApparatusWithoutAcceptedPlan: true },
});
assert.equal(kirchhoffOn.representation, null, "a failed-plan other-subject Kirchhoff lesson still draws no two-battery network");

console.log("strict engine fallback verification passed");
