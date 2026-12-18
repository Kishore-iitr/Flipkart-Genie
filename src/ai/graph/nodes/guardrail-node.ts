import { GenieState } from "../../state/genie-state";
import { checkInputGuardrail, checkOutputGuardrail } from "../../guardrails/nemo-guardrail";
import { traceStep } from "../../observability/langsmith";

const tracedInputCheck = traceStep("nemo-input-guardrail", "tool", checkInputGuardrail);
const tracedOutputCheck = traceStep("nemo-output-guardrail", "tool", checkOutputGuardrail);

export async function inputGuardrailNode(state: GenieState): Promise<Partial<GenieState>> {
  const result = await tracedInputCheck(state.userQuery);

  if (!result.allowed) {
    return {
      guardrailBlocked: true,
      guardrailReason: result.rail || "input_safety_rail",
      finalResponse: result.content,
      recommendedProducts: [],
      groceryBasket: [],
      reasoning: `Blocked by NeMo Guardrails (${result.engine}): ${result.rail || "input safety policy"}.`,
    };
  }

  return {
    guardrailBlocked: false,
    userQuery: result.status === "modified" && result.content ? result.content : state.userQuery,
  };
}

export async function outputGuardrailNode(state: GenieState): Promise<Partial<GenieState>> {
  if (!state.finalResponse) return {};

  const result = await tracedOutputCheck(state.userQuery, state.finalResponse);
  if (!result.allowed) {
    return {
      guardrailBlocked: true,
      guardrailReason: result.rail || "output_safety_rail",
      finalResponse: result.content,
      recommendedProducts: [],
      groceryBasket: [],
      reasoning: `${state.reasoning ? state.reasoning + " " : ""}Output filtered by NeMo Guardrails (${result.engine}): ${result.rail || "output safety policy"}.`,
    };
  }

  if (result.status === "modified" && result.content) {
    return { finalResponse: result.content };
  }

  return {};
}
