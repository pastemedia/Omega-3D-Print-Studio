// Separate metadata keeps opening history independent of total geometry size.
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return {
    bytes: bytes.length,
    hash: Array.from(new Uint8Array(hash)).join("."),
  };
}
async function database() {
  const req = indexedDB.open("omega-history", 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore("versions", {
      keyPath: "id",
      autoIncrement: true,
    });
    req.result.createObjectStore("data");
  };
  let timer;
  try {
    return await Promise.race([
      request(req),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Storage timed out")), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function commit(db, meta, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["versions", "data"], "readwrite", {
      durability: "strict",
    });
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const versions = tx.objectStore("versions"),
      data = tx.objectStore("data");
    const list = versions.getAll();
    list.onsuccess = () => {
      const rows = list.result.reverse();
      let bytes = meta.bytes;
      for (const [i, row] of rows.entries()) {
        bytes += row.bytes;
        if (i >= 11 || bytes > 192000000) {
          versions.delete(row.id);
          data.delete(row.id);
        }
      }
      const add = versions.add(meta);
      add.onsuccess = () => data.put(value, add.result);
    };
  });
}
export async function recoveryPanel({ decode, restore, download }) {
  const button = document.getElementById("versions"),
    panel = document.getElementById("historyPanel"),
    info = document.getElementById("historyInfo"),
    list = document.getElementById("historyList");
  let db,
    last,
    pending,
    busy = false,
    warning = "",
    legacy;
  window.addEventListener("beforeunload", (event) => {
    if (busy || !last) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  let generation = 0;
  panel.addEventListener("close", () => generation++);
  const key = "omega3d-draft";
  function status(label, failed = false) {
    button.textContent = label;
    button.classList.toggle("attention", failed || !!warning);
  }
  const rows = async () =>
    (
      await request(db.transaction("versions").objectStore("versions").getAll())
    ).reverse();
  async function read(row) {
    const value = await request(
      db.transaction("data").objectStore("data").get(row.id),
    );
    if (typeof value !== "string" || (await digest(value)).hash !== row.hash)
      throw Error("Damaged draft");
    return { value, project: decode(value) };
  }
  async function flush() {
    busy = true;
    while (pending) {
      const item = pending;
      pending = null;
      try {
        const signature = await digest(item.value);
        if (signature.bytes > 96000000) throw Error("Oversize draft");
        await commit(db, { ...signature, ...item.meta }, item.value);
        if (legacy) {
          try {
            if (localStorage.getItem(key) === legacy)
              localStorage.removeItem(key);
          } catch {}
          legacy = null;
        }
        if (!pending) status(warning ? "History · Check" : "History · Saved");
      } catch {
        if (pending) continue;
        last = null;
        status("Save manually", true);
      }
    }
    busy = false;
  }
  function save(value, project) {
    if (!db || value === last) return;
    last = value;
    pending = {
      value,
      meta: { time: Date.now(), bed: project.bed, count: project.parts.length },
    };
    status("Saving…");
    if (!busy) void flush();
  }
  button.onclick = async () => {
    const current = ++generation;
    panel.showModal();
    list.replaceChildren();
    info.textContent = busy
      ? "Save pending. Reopen history after saving."
      : warning ||
        "Up to 12 local drafts across projects. Restore can be undone.";
    if (!db || !last)
      info.textContent =
        "Autosave unavailable. Use Save project to keep a separate file.";
    if (!db) return;
    try {
      for (const row of await rows()) {
        if (current !== generation) return;
        const line = document.createElement("div");
        const description = document.createElement("div");
        description.textContent =
          new Date(row.time).toLocaleString() + " · " + row.bed;
        const detail = document.createElement("div");
        detail.textContent =
          "Version " +
          row.id +
          " · " +
          row.count +
          (row.count === 1 ? " part · " : " parts · ") +
          (row.bytes / 1000).toLocaleString() +
          " kB";
        description.append(detail);
        line.append(description);
        for (const name of ["Download", "Restore"]) {
          const action = document.createElement("button");
          action.textContent = name;
          action.onclick = async () => {
            const operation = ++generation;
            // Ignore delayed reads after dismissal or a newer selection.
            try {
              const entry = await read(row);
              if (operation !== generation || !panel.open) return;
              if (name === "Download") download("omega3d", entry.value);
              else if (restore(entry.project)) panel.close();
            } catch {
              if (operation !== generation) return;
              info.textContent =
                "Cannot read this draft. Try an earlier version.";
            }
          };
          line.append(action);
        }
        list.append(line);
      }
    } catch {
      info.textContent = "History unavailable. Save a separate file.";
    }
  };
  try {
    db = await database();
    for (const row of await rows()) {
      try {
        const entry = await read(row);
        restore(entry.project, true);
        last = entry.value;
        status(warning ? "History · Check" : "History · Saved");
        return save;
      } catch {
        warning =
          "Skipped an unreadable draft. Review the recovered project before editing.";
      }
    }
  } catch {
    db = null;
  }
  try {
    legacy = localStorage.getItem(key);
    if (legacy) restore(decode(legacy), true);
  } catch {
    warning = "The previous draft could not be loaded.";
    legacy = null;
  }
  if (!db) status("Save manually", true);
  if (warning) {
    status("History · Check", true);
    button.title = warning;
  }
  return save;
}
