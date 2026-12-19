import { useState } from "react";
import { actions } from "../chain/client.js";

// Create a new escrow through the factory. The connected account
// becomes the client. Either a single amount, or a milestone split
// (the amounts must sum to the total — the factory enforces it).

export default function CreateEscrow({ deployment, accounts, account, runTx, busy, onCreated }) {
  const [freelancer, setFreelancer] = useState("");
  const [customFreelancer, setCustomFreelancer] = useState("");
  const [mode, setMode] = useState("single");
  const [amount, setAmount] = useState("1");
  const [milestoneAmounts, setMilestoneAmounts] = useState(["1", "1"]);
  const [deadlineDays, setDeadlineDays] = useState(7);

  const effectiveFreelancer = customFreelancer.trim() || freelancer;

  // Functional updates keep the handlers correct even when React batches
  // several edits before re-rendering.
  const setMilestone = (i, value) =>
    setMilestoneAmounts((prev) => prev.map((v, j) => (j === i ? value : v)));
  const removeMilestone = (i) => setMilestoneAmounts((prev) => prev.filter((_, j) => j !== i));
  const addMilestone = () => setMilestoneAmounts((prev) => [...prev, "1"]);

  async function submit(e) {
    e.preventDefault();
    if (!effectiveFreelancer) return;
    const options = { freelancer: effectiveFreelancer, deadlineDays: Number(deadlineDays) };
    const result =
      mode === "single"
        ? await runTx("Create escrow", () =>
            actions.create(account, deployment.factory, { ...options, amountEth: amount })
          )
        : await runTx("Create milestone escrow", () =>
            actions.createMilestones(account, deployment.factory, {
              ...options,
              amountsEth: milestoneAmounts,
            })
          );
    if (result?.escrowAddress) onCreated(result.escrowAddress);
  }

  return (
    <form className="panel create-form" onSubmit={submit} data-testid="create-form">
      <h3>New escrow</h3>
      <p className="form-note">
        You ({account?.slice(0, 6)}…{account?.slice(-4)}) become the client. Funds stay locked
        until you release them, the deadline passes, or the arbiter resolves a dispute.
      </p>

      <label>
        Freelancer
        <select name="freelancer" value={freelancer} onChange={(e) => setFreelancer(e.target.value)}>
          <option value="">Select an account…</option>
          {accounts
            .filter((a) => a.address.toLowerCase() !== account?.toLowerCase())
            .map((a) => (
              <option key={a.address} value={a.address}>
                {a.label} — {a.address.slice(0, 6)}…{a.address.slice(-4)}
              </option>
            ))}
        </select>
      </label>
      <label>
        …or a freelancer address
        <input
          type="text"
          name="freelancerAddress"
          autoComplete="off"
          spellCheck={false}
          translate="no"
          value={customFreelancer}
          onChange={(e) => setCustomFreelancer(e.target.value)}
          placeholder="0x1234…abcd"
        />
      </label>

      <div className="mode-row" role="radiogroup" aria-label="Escrow type">
        <label>
          <input
            type="radio"
            name="escrowMode"
            checked={mode === "single"}
            onChange={() => setMode("single")}
          />{" "}
          Single payment
        </label>
        <label>
          <input
            type="radio"
            name="escrowMode"
            checked={mode === "milestones"}
            onChange={() => setMode("milestones")}
          />{" "}
          Milestones
        </label>
      </div>

      {mode === "single" ? (
        <label>
          Amount (ETH)
          <input
            type="number"
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            min="0"
            step="0.1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      ) : (
        <div className="milestone-inputs">
          {milestoneAmounts.map((value, i) => (
            <label key={i}>
              Milestone {i + 1} (ETH)
              <span className="milestone-input-row">
                <input
                  type="number"
                  name={`milestone-${i + 1}`}
                  inputMode="decimal"
                  autoComplete="off"
                  min="0"
                  step="0.1"
                  value={value}
                  onChange={(e) => setMilestone(i, e.target.value)}
                />
                {milestoneAmounts.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={`Remove milestone ${i + 1}`}
                    onClick={() => removeMilestone(i)}
                  >
                    <span aria-hidden="true">✕</span>
                  </button>
                )}
              </span>
            </label>
          ))}
          <button
            type="button"
            className="btn btn-small"
            onClick={addMilestone}
          >
            + Add milestone
          </button>
          <p className="form-note">
            Total: {milestoneAmounts.reduce((sum, v) => sum + (Number(v) || 0), 0)} ETH
          </p>
        </div>
      )}

      <label>
        Deadline (days from now)
        <input
          type="number"
          name="deadlineDays"
          inputMode="numeric"
          autoComplete="off"
          min="1"
          value={deadlineDays}
          onChange={(e) => setDeadlineDays(e.target.value)}
        />
      </label>

      <button className="btn btn-primary" type="submit" disabled={busy || !effectiveFreelancer}>
        {busy ? "Creating…" : "Create Escrow"}
      </button>
    </form>
  );
}
