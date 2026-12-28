import { fitRequest } from "./fit-check.mjs";

const describe = (hit) =>
  !hit
    ? "Clear"
    : hit.kind === "Contact"
      ? "Contact"
      : hit.kind === "Clearance"
        ? hit.gap.toFixed(4) + " mm gap"
        : hit.volume.toLocaleString("en-US", { maximumFractionDigits: 4 }) +
          " mm³ overlap";

export function fitPanel() {
  const panel = document.getElementById("fitPanel"),
    summary = document.getElementById("fitSummary"),
    list = document.getElementById("fitPairs"),
    limit = document.getElementById("fitLimit"),
    run = document.getElementById("fitRun");
  let worker, timer;
  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
  }
  function reset() {
    stop();
    panel.hidden = true;
    panel.open = false;
    list.replaceChildren();
    run.onclick = limit.oninput = null;
  }
  function compare(original, stage, boxes, highlight, isolate, report) {
    panel.hidden = false;
    const count = (original.length * (original.length - 1)) / 2;
    const clear = () => {
      stop();
      list.replaceChildren();
      highlight([]);
      report?.(null);
      summary.dataset.state = "pending";
      summary.textContent = "Fit check · Run again for the new clearance";
    };
    function complete(rows) {
      stop();
      highlight(rows);
      report?.(rows);
      const overlaps = rows.filter((r) => r.after?.kind === "Overlap").length;
      const contacts = rows.filter((r) => r.after?.kind === "Contact").length;
      const near = rows.filter((r) => r.after?.kind === "Clearance").length;
      summary.dataset.state = overlaps
        ? "danger"
        : contacts || near
          ? "warn"
          : "ok";
      summary.textContent =
        "Result · " +
        count +
        " pair" +
        (count === 1 ? "" : "s") +
        " checked · " +
        overlaps +
        (overlaps === 1 ? " overlap · " : " overlaps · ") +
        contacts +
        (contacts === 1 ? " contact · " : " contacts · ") +
        near +
        " below clearance · " +
        (limit.valueAsNumber || 0) +
        " mm minimum";
      for (const r of rows) {
        const row = document.createElement("div");
        row.textContent =
          "Parts " +
          (r.a + 1) +
          " + " +
          (r.b + 1) +
          " · " +
          (report
            ? describe(r.after)
            : r.change +
              " · " +
              describe(r.before) +
              " → " +
              describe(r.after));
        if ([r.before, r.after].some((hit) => hit?.kind === "Overlap")) {
          const button = document.createElement("button");
          button.textContent = "Show intersection";
          button.setAttribute("aria-pressed", "false");
          button.onclick = () => {
            const active = button.getAttribute("aria-pressed") === "true";
            stop();
            for (const other of list.querySelectorAll("button")) {
              other.textContent = "Show intersection";
              other.setAttribute("aria-pressed", "false");
            }
            highlight(rows);
            if (active) return;
            button.setAttribute("aria-pressed", "true");
            button.textContent = "Cancel loading";
            function failed() {
              stop();
              button.setAttribute("aria-pressed", "false");
              button.textContent = "View unavailable · Retry";
            }
            try {
              const current = (worker = new Worker("hollow.js", {
                type: "module",
              }));
              current.onmessage = ({ data }) => {
                if (worker !== current) return;
                const pair = data.rows?.[0];
                if (!pair) return failed();
                stop();
                isolate(pair);
                button.textContent = "Hide intersection";
              };
              current.onerror = () => {
                if (worker === current) failed();
              };
              timer = setTimeout(failed, 60000);
              const parts = {};
              for (const i of [r.a, r.b])
                parts[i] = [original[i], stage.parts[i]];
              current.postMessage({
                fit: {
                  parts,
                  pairs: [[r.a, r.b]],
                  clearance: 0,
                  isolate: true,
                },
              });
            } catch {
              failed();
            }
          };
          row.append(" ", button);
        }
        list.append(row);
      }
      if (!rows.length)
        list.textContent = report
          ? "No contact, overlap or clearance violation detected."
          : "No contact, overlap or clearance violation in either state.";
    }
    function fail(reason) {
      stop();
      summary.dataset.state = "warn";
      summary.textContent = "Fit check incomplete · " + reason;
    }
    run.onclick = () => {
      clear();
      const clearance = limit.valueAsNumber;
      if (!Number.isFinite(clearance) || clearance < 0 || clearance > 20)
        return fail("Use 0–20 mm.");
      const fit = fitRequest(original, stage, boxes, clearance);
      if (!fit.pairs.length) return complete([]);
      summary.textContent = "Checking mesh intersections…";
      try {
        const current = (worker = new Worker("hollow.js", { type: "module" }));
        current.onmessage = ({ data }) => {
          if (worker !== current) return;
          if (data.error) fail(data.error);
          else complete(data.rows);
        };
        current.onerror = () => {
          if (worker === current) fail("Mesh worker unavailable.");
        };
        timer = setTimeout(
          () => fail("Timed out. Try a smaller project."),
          60000,
        );
        current.postMessage({ fit });
      } catch {
        fail("Could not start the mesh check.");
      }
    };
    limit.oninput = clear;
    run.click();
  }
  reset();
  return { reset, compare };
}
