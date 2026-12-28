import { randomUUID } from "node:crypto";
import { isIPv4 } from "node:net";

// No discovery, automatic retries, redirects or printer-control endpoints.
export function destination({ host, key, service, allowHttp }) {
  if (!["OctoPrint", "Moonraker"].includes(service))
    throw Error("Choose a printer service.");
  if (
    typeof host !== "string" ||
    host.length > 512 ||
    !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(host)
  )
    throw Error("Use a server origin with scheme and optional port only.");
  let url;
  try {
    url = new URL(host);
  } catch {
    throw Error("Invalid printer address.");
  }
  if (url.protocol === "http:") {
    const ip = url.hostname;
    const local =
      isIPv4(ip) &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip);
    if (!local || allowHttp !== true)
      throw Error(
        "HTTP requires a private IPv4 address and explicit consent. Use HTTPS when possible.",
      );
  }
  if (typeof key !== "string" || !key || key.length > 256 || /[^!-~]/.test(key))
    throw Error("Enter the printer server API key.");
  return url.origin;
}

async function request(target, path, body) {
  const origin = destination(target);
  const options = {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: { "X-Api-Key": target.key },
    signal: AbortSignal.timeout(body ? 120000 : 10000),
  };
  if (body) options.body = body;
  let response;
  try {
    response = await fetch(origin + path, options);
  } catch {
    throw Error(
      body
        ? "Upload unconfirmed. Check server files before retrying."
        : "Connection failed. Check address, TLS certificate and network. Redirects are blocked.",
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(
      "Server returned HTTP " +
        response.status +
        ". Check service and API permissions.",
    );
  }
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 262144) throw Error();
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Error(
      body
        ? "Invalid upload receipt. Check server files before retrying."
        : "Invalid or oversized status response.",
    );
  }
}

export async function printerStatus(target) {
  const octo = target.service === "OctoPrint";
  const data = await request(
    target,
    octo ? "/api/job" : "/printer/objects/query?print_stats&display_status",
  );
  const status = data?.result?.status;
  const state = octo ? data?.state : status?.print_stats?.state;
  const completion = octo
    ? data?.progress?.completion
    : status?.display_status?.progress;
  if (
    typeof state !== "string" ||
    !state.trim() ||
    state.length > 80 ||
    state.includes(target.key)
  )
    throw Error("Unexpected printer status.");
  const percent = Number.isFinite(completion)
    ? Math.round(completion * (octo ? 1 : 100))
    : null;
  return {
    state,
    percent:
      percent !== null && percent >= 0 && percent <= 100 ? percent : null,
  };
}

export function requireHeaterReview(output) {
  const blocks = output?.path?.uploadBlocks;
  if (!Array.isArray(blocks))
    throw Error("Heater review missing. Slice again.");
  if (blocks.length)
    throw Error(
      "Upload held · " +
        blocks.join(" · ") +
        ". Check the profile’s heater commands and slice again.",
    );
}
export async function uploadJob(target, output) {
  if (!output || output.ext !== "gcode" || !output.bytes?.length)
    throw Error("Slice a native FDM job first.");
  const octo = target.service === "OctoPrint";
  requireHeaterReview(output);
  const name = "Omega-" + randomUUID() + ".gcode";
  const body = new FormData();
  body.append("print", "false");
  if (octo) body.append("select", "false");
  else body.append("root", "gcodes");
  body.append(
    "file",
    new Blob([output.bytes], { type: "application/octet-stream" }),
    name,
  );
  const data = await request(
    target,
    octo ? "/api/files/local" : "/server/files/upload",
    body,
  );
  const file = octo ? data?.files?.local?.name : data?.item?.path;
  if (
    file !== name ||
    data?.print_started === true ||
    data?.print_queued === true ||
    data?.done === false
  )
    throw Error(
      "Unexpected upload receipt. Check printer and server files before retrying.",
    );
  return { file };
}
