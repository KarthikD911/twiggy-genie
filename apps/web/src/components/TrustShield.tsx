import type { Cart, SafetyCheck, SafetyReceipt } from "../types";

export function summarizeReceipt(receipt: SafetyReceipt | null) {
  const checks = receipt?.checks ?? [];
  // Customer approval is a separate step, not part of the safety-check count.
  const applicable = checks.filter((check) => check.id !== "confirmation" && check.status !== "not_evaluated");
  const passed = applicable.filter((check) => check.status === "passed").length;
  const failed = checks.filter((check) => check.status === "failed").length;
  const awaiting = applicable.filter((check) => check.status === "awaiting").length;
  const notEvaluated = checks.filter((check) => check.id !== "confirmation" && check.status === "not_evaluated").length;
  return { passed, total: applicable.length, failed, awaiting, notEvaluated,
    confirmation: checks.find((check) => check.id === "confirmation")?.status,
    verified: Boolean(receipt?.all_required_passed && applicable.length && passed === applicable.length && !failed),
  };
}

const chipLabels: Record<string, string> = {
  diet: "Saved diet", request_diet: "Request diet", allergens: "Saved allergens",
  request_allergens: "Request allergens", budget: "Saved budget", request_budget: "Request budget",
  restaurant: "Restaurant availability", address: "Delivery address", eta: "Delivery estimate",
  cart: "Cart contents",
};

const statusLabels: Record<SafetyCheck["status"], string> = {
  passed: "Passed", failed: "Failed", awaiting: "Awaiting", not_evaluated: "Not evaluated",
};

function chipLabel(check: SafetyCheck, cart?: Cart | null) {
  const label = chipLabels[check.id] ?? check.label;
  const cap = check.id === "budget" ? cart?.budget : check.id === "request_budget" ? cart?.request_budget : null;
  return cap != null ? `${label} ≤ ₹${cap}` : label;
}

export function TrustShield({ receipt, cart }: { receipt: SafetyReceipt | null; cart?: Cart | null }) {
  const summary = summarizeReceipt(receipt);
  const checks = receipt?.checks ?? [];
  const visibleChecks = checks.filter((check) => check.id !== "confirmation" && (
    check.status === "failed" || check.status === "awaiting" ||
    ["diet", "allergens", "budget", "restaurant", "cart"].includes(check.id) ||
    (check.id.startsWith("request_") && check.status !== "not_evaluated")
  ));
  const tone = summary.failed ? "failed" : summary.verified ? "verified" : "neutral";
  return (
    <section className={`trust-shield trust-${tone}`} aria-label="Trust Shield">
      <div className="trust-heading">
        <span className="trust-icon" aria-hidden="true">🛡</span>
        <div className="trust-heading-copy">
          <h3>Trust Shield</h3>
          <p>
            {summary.total ? `${summary.passed}/${summary.total} applicable checks passed` : "Checks not evaluated"}
          </p>
        </div>
      </div>
      <div className="trust-status-row" aria-live="polite">
        {summary.failed > 0 ? <span className="trust-chip check-failed">{summary.failed} failed</span>
          : summary.verified ? <span className="trust-chip check-passed">✓ Applicable checks passed</span> : <span className="trust-chip check-not_evaluated">Not fully verified</span>}
        {summary.awaiting > 0 && <span className="trust-chip check-awaiting">{summary.awaiting} awaiting</span>}
        {summary.confirmation && <span className={`trust-chip check-${summary.confirmation}`}>Approval: {statusLabels[summary.confirmation]}</span>}
      </div>
      {visibleChecks.length > 0 && <div className="trust-chips">
        {visibleChecks.map((check) => (
          <span className={`trust-chip check-${check.status}`} key={check.id} title={check.detail}>
            {check.status === "passed" ? "✓ " : check.status === "failed" ? "! " : ""}
            {chipLabel(check, cart)}{check.status === "passed" ? "" : check.id === "allergens" && check.status === "not_evaluated" && check.detail.startsWith("No listed allergens are saved") ? " · None set" : ` · ${statusLabels[check.status]}`}
          </span>
        ))}
      </div>}
      {summary.failed > 0 && <p className="trust-warning">Resolve failed checks before checkout.</p>}
      <p className="trust-secondary">{summary.notEvaluated > 0 ? `${summary.notEvaluated} not evaluated. ` : ""}Listed allergens only; cross-contact not verified.</p>
      <details className="trust-details">
        <summary>View full Safety Receipt</summary>
        {!checks.length && <p className="trust-secondary">Checks appear when the server returns your cart receipt.</p>}
        <ul>
          {checks.map((check) => (
            <li key={check.id} className={`receipt-check receipt-${check.status}`}>
              <strong>{check.label}: {statusLabels[check.status]}</strong>
              <p>{check.detail}</p>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
