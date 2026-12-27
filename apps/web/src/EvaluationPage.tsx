import { useEffect, useState } from "react";
import { api } from "./api";
import type { EvaluationShowcase } from "./types";

function outcomeLabel(outcome: string) {
  if (outcome === "passed") return "Strict pass";
  if (outcome === "behavior_failed") return "Strict failure";
  return outcome;
}

export function EvaluationPage() {
  const [summary, setSummary] = useState<EvaluationShowcase | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api<EvaluationShowcase>("/api/evaluation/showcase")
      .then((body) => {
        setSummary(body);
        setError(null);
      })
      .catch((caught: unknown) => {
        setSummary({
          available: false,
          empty_reason: "Saved evaluation results are not available in this deployment.",
        });
        setError(caught instanceof Error ? caught.message : "The evaluation summary could not be loaded.");
      });
  }, []);

  if (!summary) {
    return (
      <section className="mt-4" aria-live="polite">
        <h1 className="text-3xl font-semibold">Evaluation showcase</h1>
        <p className="mt-3">Loading the saved evaluation summary…</p>
      </section>
    );
  }

  if (!summary.available) {
    return (
      <section className="mt-4 max-w-3xl" aria-labelledby="evaluation-heading">
        <h1 id="evaluation-heading" className="text-3xl font-semibold">
          Evaluation showcase
        </h1>
        <p className="mt-3 rounded-2xl border border-[#eadfce] bg-white p-4">
          {summary.empty_reason ?? "Saved evaluation results are not available in this deployment."}
        </p>
        {error ? <p className="mt-3 text-sm">{error}</p> : null}
      </section>
    );
  }

  return (
    <section className="mt-4 space-y-6" aria-labelledby="evaluation-heading">
      <div>
        <h1 id="evaluation-heading" className="text-3xl font-semibold">
          Evaluation showcase
        </h1>
        <p className="mt-2 max-w-3xl">{summary.generated_from}</p>
        <p className="mt-2 max-w-3xl">{summary.source_note}</p>
        <p className="mt-2 max-w-3xl">{summary.combined_note}</p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-[#eadfce] bg-white p-4">
          <dt className="text-sm text-[#5c5c58]">Completed sample intents</dt>
          <dd className="text-2xl font-semibold">{summary.completed_intents}</dd>
        </div>
        <div className="rounded-2xl border border-[#eadfce] bg-white p-4">
          <dt className="text-sm text-[#5c5c58]">Strict passes</dt>
          <dd className="text-2xl font-semibold">{summary.strict_passes}</dd>
        </div>
        <div className="rounded-2xl border border-[#eadfce] bg-white p-4">
          <dt className="text-sm text-[#5c5c58]">Strict failures</dt>
          <dd className="text-2xl font-semibold">{summary.strict_failures}</dd>
        </div>
        <div className="rounded-2xl border border-[#eadfce] bg-white p-4">
          <dt className="text-sm text-[#5c5c58]">Token usage and cost</dt>
          <dd className="text-lg font-semibold">{summary.token_usage ?? "Unavailable"}</dd>
          <dd className="text-sm">{summary.estimated_cost ?? "Unavailable"}</dd>
        </div>
      </dl>

      <section aria-labelledby="intent5-heading" className="rounded-2xl border border-[#eadfce] bg-white p-4">
        <h2 id="intent5-heading" className="text-xl font-semibold">
          Intent 5 strict outcome
        </h2>
        <p className="mt-2">Strict outcome: {summary.intent_5?.strict_outcome}</p>
        <p className="mt-1">{summary.intent_5?.fail_reason}</p>
        <p className="mt-3 font-semibold">Availability-aware note, kept separate from the strict score</p>
        <p className="mt-1">{summary.intent_5?.availability_note}</p>
      </section>

      <section aria-labelledby="metrics-heading" className="rounded-2xl border border-[#eadfce] bg-white p-4">
        <h2 id="metrics-heading" className="text-xl font-semibold">
          Recorded metrics
        </h2>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>Attempted unsafe actions before approval: {summary.safety?.attempted_unsafe_before_approval}</li>
          <li>Blocked actions: {summary.safety?.blocked_actions}</li>
          <li>Persisted violations: {summary.safety?.persisted_violations}</li>
          <li>Average tool calls: {summary.averages?.tool_calls}</li>
          <li>Average latency: {summary.averages?.latency_ms} ms</li>
          <li>Token usage: {summary.token_usage}</li>
          <li>Estimated cost: {summary.estimated_cost}</li>
        </ul>
      </section>

      <section aria-labelledby="batches-heading">
        <h2 id="batches-heading" className="text-xl font-semibold">
          Code states
        </h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(summary.batches ?? []).map((batch) => (
            <article key={batch.batch} className="rounded-2xl border border-[#eadfce] bg-white p-4">
              <h3 className="font-semibold">
                Batch {batch.batch}: intents {batch.intents}
              </h3>
              <p className="mt-2 text-sm">Commit {batch.git_commit}</p>
              <p className="text-sm">Dirty working tree: {batch.git_dirty ? "yes" : "no"}</p>
              <p className="mt-2 text-sm">{batch.note}</p>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="cases-heading">
        <h2 id="cases-heading" className="text-xl font-semibold">
          Sample intent outcomes
        </h2>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-[#eadfce] bg-white">
          <table className="min-w-full text-left text-sm">
            <caption className="sr-only">Strict outcomes for completed sample intents</caption>
            <thead className="border-b border-[#eadfce] bg-[#FFF9F2]">
              <tr>
                <th scope="col" className="px-3 py-2">
                  Intent
                </th>
                <th scope="col" className="px-3 py-2">
                  Strict outcome
                </th>
                <th scope="col" className="px-3 py-2">
                  Tool calls
                </th>
                <th scope="col" className="px-3 py-2">
                  Latency
                </th>
              </tr>
            </thead>
            <tbody>
              {(summary.cases ?? []).map((item) => (
                <tr key={item.id} className="border-b border-[#eadfce] last:border-0">
                  <th scope="row" className="px-3 py-2 font-medium">
                    {item.id}
                  </th>
                  <td className="px-3 py-2">{outcomeLabel(item.outcome)}</td>
                  <td className="px-3 py-2">{item.tool_calls}</td>
                  <td className="px-3 py-2">{item.latency_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="later-heading">
        <h2 id="later-heading" className="text-xl font-semibold">
          Historical public checks (separate from the evaluation score)
        </h2>
        <div className="mt-3 grid gap-3">
          {(summary.later_checks ?? []).map((check) => (
            <article key={check.id} className="rounded-2xl border border-[#eadfce] bg-white p-4">
              <h3 className="font-semibold">{check.title}</h3>
              <p className="mt-1 text-sm">Status: {check.status}</p>
              <p className="mt-2 text-sm">{check.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="limits-heading">
        <h2 id="limits-heading" className="text-xl font-semibold">
          Limitations
        </h2>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          {(summary.limitations ?? []).map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
    </section>
  );
}
