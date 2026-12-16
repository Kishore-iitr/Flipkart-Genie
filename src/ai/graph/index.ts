import { StateGraph, START, END } from "@langchain/langgraph";
import { GenieState, genieStateChannels } from "../state/genie-state";
import { analyzerNode } from "./nodes/analyzer-node";
import { retrievalNode } from "./nodes/retrieval-node";
import { generatorNode } from "./nodes/generator-node";
import { groceryNode } from "./nodes/grocery-node";
import { inputGuardrailNode, outputGuardrailNode } from "./nodes/guardrail-node";

// Define the optimized graph with NeMo Guardrails entry/exit rails
const workflow = new StateGraph<GenieState>({ channels: genieStateChannels })
  .addNode("input_guardrail_node", inputGuardrailNode)
  .addNode("analyzer_node", analyzerNode)
  .addNode("retrieval_node", retrievalNode)
  .addNode("generator_node", generatorNode)
  .addNode("grocery_node", groceryNode)
  .addNode("output_guardrail_node", outputGuardrailNode)
  .addNode("clarification_node", async (state: GenieState) => ({
    finalResponse: state.clarificationQuestion || "Could you provide more details?",
  }));

// Wiring
workflow.addEdge(START, "input_guardrail_node");

workflow.addConditionalEdges(
  "input_guardrail_node",
  (state: GenieState) => {
    if (state.guardrailBlocked) return END;
    return "analyzer_node";
  }
);

// Conditional edge after analyzer:
workflow.addConditionalEdges(
  "analyzer_node",
  (state: GenieState) => {
    if (state.needsClarification) return "clarification_node";
    const groceryIntents = ["recipe_request", "meal_plan_request", "grocery_request", "diet_request"];
    if (groceryIntents.includes(state.intent)) return "grocery_node";
    return "retrieval_node";
  }
);

workflow.addEdge("clarification_node", "output_guardrail_node");
workflow.addEdge("retrieval_node", "generator_node");
workflow.addEdge("generator_node", "output_guardrail_node");
workflow.addEdge("grocery_node", "output_guardrail_node");
workflow.addEdge("output_guardrail_node", END);

export const appGraph = workflow.compile();
