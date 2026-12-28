export function checkProposedEdit(
  before,
  after,
  commit,
  reset,
  travel = false,
  rotation,
) {
  const $ = (id) => document.getElementById(id),
    dialog = $("guardDialog"),
    status = $("guardStatus"),
    dismiss = $("guardDismiss");
  let worker, timer;
  const stop = () => {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  };
  const fail = (message) => {
    stop();
    status.textContent = message;
    dismiss.textContent = "Close";
  };
  status.textContent = rotation
    ? "Checking final positions and rotation…"
    : travel
      ? "Checking final positions and straight travel…"
      : "Checking proposed positions across all parts…";
  dismiss.textContent = "Cancel edit";
  dismiss.onclick = () => {
    stop();
    dialog.close();
  };
  dialog.oncancel = stop;
  dialog.onclose = () => {
    stop();
    dialog.oncancel = dialog.onclose = dismiss.onclick = null;
    reset();
  };
  dialog.showModal();
  try {
    worker = new Worker("hollow.js", { type: "module" });
    worker.onerror = () => fail("Mesh check unavailable. Edit cancelled.");
    worker.onmessageerror = () =>
      fail("Unreadable check result. Edit cancelled.");
    worker.onmessage = ({ data }) => {
      if (!dialog.open || !worker) return;
      if (!Array.isArray(data?.blocked))
        return fail("Edit cancelled. " + (data?.error || "Incomplete check."));
      if (data.blocked.length) {
        const volume = (v) => (v ? Number(v.toPrecision(6)) : 0);
        return fail(
          "Edit blocked. Original positions kept.\n\n" +
            data.blocked
              .map(
                (r) =>
                  "Parts " +
                  (r.a + 1) +
                  " + " +
                  (r.b + 1) +
                  " · " +
                  (r.path ??
                    r.change +
                      " · " +
                      volume(r.before?.volume) +
                      " → " +
                      volume(r.after.volume) +
                      " mm³"),
              )
              .join("\n"),
        );
      }
      stop();
      dialog.close();
      commit();
    };
    timer = setTimeout(
      () => fail("Mesh check timed out. Edit cancelled."),
      60000,
    );
    worker.postMessage({ guard: { before, after, travel, rotation } });
  } catch {
    fail("Unable to start mesh check. Edit cancelled.");
  }
}
