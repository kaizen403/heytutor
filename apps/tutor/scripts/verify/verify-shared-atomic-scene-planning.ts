import assert from "node:assert/strict";
import { createFallbackTurnPlanV3 } from "@heytutor/tutor-core";
import { deriveSceneGate } from "../../features/tutor-session/lib/scene/productionSceneSelection";

function gate(question: string, visualRequirement: "required" | "none" = "required") {
  return deriveSceneGate({
    question,
    turnPlan: { ...createFallbackTurnPlanV3(question), visualRequirement },
    problemIR: null,
  });
}

const bohr = "Draw circular Bohr orbits n=1, n=2 and n=3 for hydrogen and a separate qualitative energy-level view. Mark the nucleus, electron, and ionization limit; state when the drawing is not to scale.";
assert(gate(bohr).shouldAttemptLlmScene, "a shared atomic-structure family must allow the requested physics scene");
assert.equal(gate(bohr, "none").shouldAttemptLlmScene, false, "retain a settled no-figure decision");

for (const question of [
  "Draw the orbital box diagram of the electron configuration of nitrogen.",
  "Plot the radial probability and wavefunction for the 1s and 2s orbitals of hydrogen.",
  "Draw a molecular orbital energy level diagram of O2 with unpaired electrons.",
  "Draw Bohr orbits for hydrogen and the orbital box diagram of the electron configuration of nitrogen.",
]) {
  const result = gate(question);
  assert(result.chemistryLane, question);
  assert.equal(result.shouldAttemptLlmScene, false, question);
}

const invalid = gate(bohr.replace("n=3", "n=0"));
assert.equal(invalid.shouldAttemptLlmScene, false, "an unsupported atomic state must not use the shared atomic-level exception");

console.log("shared atomic scene planning: required physics request and six policy controls pass");
