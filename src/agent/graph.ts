import type { RunnableConfig } from "@langchain/core/runnables";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { NOT_FOUND_MESSAGE, type KnowledgeService } from "../service.js";
import type { Principal } from "../security/keys.js";
import type { Passage } from "../types.js";
import { OpenAiCompatLlm, type LlmClient } from "./llm.js";
import {
  GENERATE_SYSTEM,
  GRADE_SYSTEM,
  REWRITE_SYSTEM,
  ROUTE_SYSTEM,
  generateUser,
  gradeUser,
  rewriteUser,
  routeUser,
} from "./prompts.js";

/** Models emit typographic spaces and hyphens (e.g. "31\u202fMarch"); clients get plain ASCII ones. */
export function normalizeText(s: string): string {
  return s
    .replace(/[\u00a0\u2007\u202f\u2009\u200a]/g, " ")
    .replace(/[\u2010\u2011\u2012\u2013]/g, "-")
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .trim();
}

export interface Citation {
  doc_id: string;
  title: string;
  section_id: string;
  section: string;
  version: string;
}

export interface AskResult {
  answer: string;
  citations: Citation[];
  found: boolean;
  /** Node path taken, for debugging and evaluation (not part of the public API). */
  trace: string[];
}

const State = Annotation.Root({
  question: Annotation<string>(),
  searchQuery: Annotation<string>(),
  rewriteCount: Annotation<number>(),
  routeDecision: Annotation<"knowledge" | "other">(),
  passages: Annotation<Passage[]>(),
  relevant: Annotation<boolean>(),
  draftAnswer: Annotation<string>(),
  draftCitations: Annotation<number[]>(),
  verified: Annotation<boolean>(),
  answer: Annotation<string>(),
  citations: Annotation<Citation[]>(),
  found: Annotation<boolean>(),
  trace: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});

type S = typeof State.State;

const routeSchema = z.object({ route: z.enum(["knowledge", "other"]) });
const gradeSchema = z.object({ relevant: z.boolean(), useful: z.array(z.number()).default([]) });
const rewriteSchema = z.object({ query: z.string().min(1) });
const generateSchema = z.object({
  answerable: z.boolean(),
  answer: z.string().default(""),
  citations: z.array(z.number()).default([]),
});

/** The team never enters graph state or any prompt: it only travels in `configurable`. */
function principalOf(config?: RunnableConfig): Principal {
  const p = config?.configurable?.principal as Principal | undefined;
  if (!p) throw new Error("principal missing from graph config");
  return p;
}

export function buildGraph(service: KnowledgeService, llm: LlmClient = new OpenAiCompatLlm()) {
  const route = async (state: S) => {
    const r = await llm.json("fast", ROUTE_SYSTEM, routeUser(state.question), routeSchema);
    return { routeDecision: r.route, trace: ["route"] };
  };

  const retrieve = async (state: S, config?: RunnableConfig) => {
    const res = await service.search(principalOf(config), state.searchQuery, { tool: "agent_retrieve" });
    return { passages: res.passages, trace: ["retrieve"] };
  };

  const grade = async (state: S) => {
    if (state.passages.length === 0) return { relevant: false, trace: ["grade:empty"] };
    const g = await llm.json("fast", GRADE_SYSTEM, gradeUser(state.question, state.passages), gradeSchema);
    if (!g.relevant) return { relevant: false, trace: ["grade:no"] };
    const keep = g.useful
      .map((n) => state.passages[n - 1])
      .filter((p): p is Passage => Boolean(p));
    return { relevant: true, passages: keep.length ? keep : state.passages, trace: ["grade:yes"] };
  };

  const rewrite = async (state: S) => {
    const r = await llm.json("fast", REWRITE_SYSTEM, rewriteUser(state.question, state.searchQuery), rewriteSchema);
    return { searchQuery: r.query, rewriteCount: state.rewriteCount + 1, trace: ["rewrite"] };
  };

  const generate = async (state: S) => {
    const g = await llm.json("main", GENERATE_SYSTEM, generateUser(state.question, state.passages), generateSchema);
    return {
      draftAnswer: g.answerable ? normalizeText(g.answer) : "",
      draftCitations: g.answerable ? g.citations : [],
      trace: ["generate"],
    };
  };

  const verify = async (state: S) => {
    const ids = [...new Set(state.draftCitations)];
    const cited = ids.map((n) => state.passages[n - 1]);
    // Every citation must point at a passage that was actually retrieved for this caller.
    const valid = state.draftAnswer.length > 0 && cited.length > 0 && cited.every(Boolean);
    if (!valid) return { verified: false, trace: ["verify:fail"] };
    const seen = new Set<string>();
    const citations: Citation[] = [];
    for (const p of cited as Passage[]) {
      const key = `${p.doc_id}#${p.section_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({
        doc_id: p.doc_id,
        title: p.title,
        section_id: p.section_id,
        section: p.section_label,
        version: p.version,
      });
    }
    return { verified: true, answer: state.draftAnswer, citations, found: true, trace: ["verify:ok"] };
  };

  // Single canonical reply for missing, restricted and irrelevant content alike.
  const refuse = async () => ({
    answer: NOT_FOUND_MESSAGE,
    citations: [] as Citation[],
    found: false,
    trace: ["refuse"],
  });

  return new StateGraph(State)
    .addNode("route", route)
    .addNode("retrieve", retrieve)
    .addNode("grade", grade)
    .addNode("rewrite", rewrite)
    .addNode("generate", generate)
    .addNode("verify", verify)
    .addNode("refuse", refuse)
    .addEdge(START, "route")
    .addConditionalEdges("route", (s: S) => (s.routeDecision === "knowledge" ? "retrieve" : "refuse"), {
      retrieve: "retrieve",
      refuse: "refuse",
    })
    .addEdge("retrieve", "grade")
    .addConditionalEdges(
      "grade",
      (s: S) => (s.relevant ? "generate" : s.rewriteCount < 1 ? "rewrite" : "refuse"),
      { generate: "generate", rewrite: "rewrite", refuse: "refuse" },
    )
    .addEdge("rewrite", "retrieve")
    .addEdge("generate", "verify")
    .addConditionalEdges("verify", (s: S) => (s.verified ? END : "refuse"), { [END]: END, refuse: "refuse" })
    .addEdge("refuse", END)
    .compile();
}

export type AgentGraph = ReturnType<typeof buildGraph>;

export async function askAgent(graph: AgentGraph, principal: Principal, question: string): Promise<AskResult> {
  const out = await graph.invoke(
    { question, searchQuery: question, rewriteCount: 0, passages: [] },
    { configurable: { principal } },
  );
  return {
    answer: out.answer ?? NOT_FOUND_MESSAGE,
    citations: out.citations ?? [],
    found: Boolean(out.found),
    trace: out.trace ?? [],
  };
}
