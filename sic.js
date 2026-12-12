/**
 * SIC task board — read-only chain helpers.
 *
 * No DOM, no dependencies, no wallet. Runs in the browser and in Node 20+.
 * SPDX-License-Identifier: MIT
 */

export const SELECTORS = Object.freeze({
  nextTaskId: "0xfdc3d8d7",
  getTask: "0x1d65e77e",
  version: "0xffa1ad74",
  feeBps: "0x24a9d853",
});

export const STATUS = Object.freeze({
  NONE: 0,
  OPEN: 1,
  ASSIGNED: 2,
  SUBMITTED: 3,
  DISPUTED: 4,
  ACCEPTED: 5,
  REFUNDED: 6,
  RESOLVED: 7,
  CANCELLED: 8,
});

export const STATUS_NAMES = Object.freeze({
  0: "None",
  1: "Open",
  2: "Assigned",
  3: "Submitted",
  4: "Disputed",
  5: "Accepted",
  6: "Refunded",
  7: "Resolved",
  8: "Cancelled",
});

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const USDC_DECIMALS = 6n;
const USDC_DENOMINATOR = 10n ** USDC_DECIMALS;

/**
 * The live SICEscrow v0.3.0 deployment on Base mainnet.
 * `fromBlock` is the contract deployment block. It is only used to recover the
 * original amount of settled tasks (the contract zeroes `Task.amount` on close).
 */
export const DEFAULT_CONFIG = Object.freeze({
  contract: "0x6a156bb17046cb941b79ac7691b242163f98a472",
  usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  chainId: 8453,
  fromBlock: 65_900_534,
  rpcUrls: Object.freeze([
    "https://mainnet.base.org",
    "https://base-rpc.publicnode.com",
    "https://gateway.tenderly.co/public/base",
  ]),
  timeoutMs: 15_000,
  requestDelayMs: 120,
  batchSize: 50,
  retries: 2,
});

export class RpcError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = "RpcError";
    Object.assign(this, info);
  }
}

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

export function normalizeConfig(overrides = {}) {
  const raw = { ...DEFAULT_CONFIG, ...(overrides || {}) };
  return {
    contract: normalizeAddress(raw.contract) || DEFAULT_CONFIG.contract,
    usdc: normalizeAddress(raw.usdc) || DEFAULT_CONFIG.usdc,
    chainId: clampInt(raw.chainId, 1, Number.MAX_SAFE_INTEGER, DEFAULT_CONFIG.chainId),
    fromBlock: normalizeBlock(raw.fromBlock),
    rpcUrls: normalizeRpcUrls([raw.rpcUrls, raw.fallbackRpcUrls].filter(Boolean)),
    timeoutMs: clampInt(raw.timeoutMs, 1_000, 60_000, DEFAULT_CONFIG.timeoutMs),
    requestDelayMs: clampInt(raw.requestDelayMs, 0, 5_000, DEFAULT_CONFIG.requestDelayMs),
    batchSize: clampInt(raw.batchSize, 1, 100, DEFAULT_CONFIG.batchSize),
    retries: clampInt(raw.retries, 1, 5, DEFAULT_CONFIG.retries),
  };
}

export function normalizeRpcUrls(input) {
  const out = [];
  for (const item of flatten(input)) {
    const value = String(item || "").trim();
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") out.push(value);
    } catch {
      // Ignore malformed URLs and keep the sane defaults.
    }
  }
  const unique = [...new Set(out)];
  return unique.length > 0 ? unique : [...DEFAULT_CONFIG.rpcUrls];
}

function flatten(value) {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (typeof value === "string") return value.split(",");
  if (value == null) return [];
  return [value];
}

function normalizeAddress(value) {
  const address = String(value || "").trim();
  return /^0x[0-9a-fA-F]{40}$/.test(address) ? address : "";
}

function normalizeBlock(value) {
  if (value == null || value === "") return DEFAULT_CONFIG.fromBlock;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) return DEFAULT_CONFIG.fromBlock;
  return number;
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

/* -------------------------------------------------------------------------- */
/* ABI encoding / decoding (only the tiny read surface this board needs)       */
/* -------------------------------------------------------------------------- */

export function encodeUint256(value) {
  const number = BigInt(value);
  if (number < 0n || number >= 1n << 256n) throw new RangeError("uint256 out of range");
  return number.toString(16).padStart(64, "0");
}

export function encodeGetTask(taskId) {
  return SELECTORS.getTask + encodeUint256(taskId);
}

export function decodeUint(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]*$/.test(hex) || hex === "0x") return null;
  try {
    return BigInt(hex);
  } catch {
    return null;
  }
}

export function decodeString(hex) {
  const body = strip0x(hex);
  if (body.length < 128) return "";
  const offset = Number(BigInt(`0x${body.slice(0, 64)}`));
  if (!Number.isSafeInteger(offset) || offset < 0) return "";
  const lengthStart = offset * 2;
  const length = Number(BigInt(`0x${body.slice(lengthStart, lengthStart + 64)}`));
  if (!Number.isSafeInteger(length) || length < 0) return "";
  const dataStart = lengthStart + 64;
  const data = body.slice(dataStart, dataStart + length * 2);
  if (data.length !== length * 2) return "";
  const bytes = Uint8Array.from(data.match(/../g)?.map((pair) => parseInt(pair, 16)) || []);
  return new TextDecoder().decode(bytes);
}

export function decodeTask(hex) {
  const body = strip0x(hex);
  if (body.length < 11 * 64) throw new Error("getTask returned a short response");
  const word = (index) => body.slice(index * 64, (index + 1) * 64);
  const address = (index) => `0x${word(index).slice(24)}`;
  return {
    poster: address(0),
    worker: address(1),
    amount: BigInt(`0x${word(2)}`),
    deadline: Number(BigInt(`0x${word(3)}`)),
    postedAt: Number(BigInt(`0x${word(4)}`)),
    submittedAt: Number(BigInt(`0x${word(5)}`)),
    feeBpsSnapshot: Number(BigInt(`0x${word(6)}`)),
    status: Number(BigInt(`0x${word(7)}`)),
    specHash: `0x${word(8)}`,
    resultHash: `0x${word(9)}`,
    disputeReasonHash: `0x${word(10)}`,
  };
}

export function parseTask(taskId, hex) {
  const task = decodeTask(hex);
  if (task.status === STATUS.NONE) throw new Error(`Task ${taskId} does not exist`);
  return {
    id: BigInt(taskId),
    ...task,
    originalAmount: task.amount,
    amountSource: task.amount > 0n ? "current" : "unknown",
  };
}

function strip0x(value) {
  return typeof value === "string" ? value.replace(/^0x/i, "") : "";
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                  */
/* -------------------------------------------------------------------------- */

export function formatUsdc(amount) {
  let value;
  try {
    value = BigInt(amount);
  } catch {
    return "—";
  }
  const negative = value < 0n;
  if (negative) value = -value;
  const whole = value / USDC_DENOMINATOR;
  let fraction = (value % USDC_DENOMINATOR).toString().padStart(6, "0").replace(/0+$/, "");
  if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${wholeText}.${fraction}`;
}

const UTC_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatUtc(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const parts = Object.fromEntries(
    UTC_FORMATTER.formatToParts(new Date(timestamp * 1000)).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} UTC`;
}

const RELATIVE_UNITS = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

export function formatRelative(timestamp, nowMs = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffSeconds = Math.round(timestamp - nowMs / 1000);
  const absolute = Math.abs(diffSeconds);
  if (absolute < 45) return diffSeconds >= 0 ? "in a moment" : "just now";
  for (const [unit, seconds] of RELATIVE_UNITS) {
    if (absolute >= seconds) {
      const value = Math.round(diffSeconds / seconds);
      return new Intl.RelativeTimeFormat("en", { numeric: "always" }).format(value, unit);
    }
  }
  return diffSeconds >= 0 ? "in a moment" : "just now";
}

export function statusName(status) {
  return STATUS_NAMES[status] || `Unknown (${status})`;
}

export function statusGroup(status) {
  if (status === STATUS.OPEN) return "open";
  if (status >= STATUS.ASSIGNED && status <= STATUS.DISPUTED) return "progress";
  if (status === STATUS.ACCEPTED || status === STATUS.RESOLVED) return "paid";
  if (status === STATUS.REFUNDED || status === STATUS.CANCELLED) return "closed";
  return "unknown";
}

export function isTerminal(status) {
  return status >= STATUS.ACCEPTED;
}

/* -------------------------------------------------------------------------- */
/* RPC transport                                                               */
/* -------------------------------------------------------------------------- */

export async function loadBoard(overrides = {}) {
  const config = normalizeConfig(overrides);
  const fetchImpl = overrides.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new RpcError("This environment has no fetch()");

  const errors = [];
  for (let cycle = 0; cycle < config.retries; cycle++) {
    for (const endpoint of config.rpcUrls) {
      try {
        overrides.onProgress?.({ phase: "connect", endpoint });
        const result = await loadFromEndpoint(endpoint, config, { ...overrides, fetchImpl });
        return { ...result, config };
      } catch (error) {
        errors.push({
          endpoint,
          message: errorMessage(error),
          rateLimited: isRateLimit(error),
        });
        overrides.onProgress?.({ phase: "retry", endpoint, error });
      }
    }
    if (cycle < config.retries - 1) await sleep(800 * (cycle + 1));
  }

  throw new RpcError(formatRpcFailure(errors), { errors });
}

async function loadFromEndpoint(endpoint, config, options) {
  const head = await rpcBatch(
    endpoint,
    [
      { method: "eth_chainId", params: [] },
      {
        method: "eth_call",
        params: [{ to: config.contract, data: SELECTORS.nextTaskId }, "latest"],
      },
      {
        method: "eth_call",
        params: [{ to: config.contract, data: SELECTORS.version }, "latest"],
      },
      {
        method: "eth_call",
        params: [{ to: config.contract, data: SELECTORS.feeBps }, "latest"],
      },
    ],
    config,
    options,
  );

  const chainId = parseUintResult(head[0], "eth_chainId");
  if (chainId !== BigInt(config.chainId)) {
    throw new RpcError(`Wrong network at ${hostOf(endpoint)}: chain ${chainId}, expected ${config.chainId}`);
  }

  const nextTaskId = parseUintResult(head[1], "nextTaskId");
  const taskCount = Number(nextTaskId - 1n);
  if (!Number.isSafeInteger(taskCount) || taskCount < 0 || taskCount > 5_000) {
    throw new RpcError(`RPC returned an implausible nextTaskId: ${nextTaskId}`);
  }

  let version = "unknown";
  try {
    version = decodeString(head[2]?.result) || "unknown";
  } catch {
    // The board still works if VERSION() is unavailable.
  }

  let feeBps = null;
  try {
    feeBps = Number(parseUintResult(head[3], "feeBps"));
  } catch {
    // Optional display value only.
  }

  const tasks = [];
  const warnings = [];
  const ids = Array.from({ length: taskCount }, (_, index) => BigInt(index + 1));
  const chunks = chunkArray(ids, config.batchSize);

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    const calls = chunk.map((id) => ({
      method: "eth_call",
      params: [{ to: config.contract, data: encodeGetTask(id) }, "latest"],
    }));
    const results = await rpcBatch(endpoint, calls, config, options);

    for (let index = 0; index < chunk.length; index++) {
      const result = results[index];
      if (result?.error) {
        warnings.push(`Task ${chunk[index]} could not be read: ${rpcErrorMessage(result.error)}`);
        continue;
      }
      try {
        tasks.push(parseTask(chunk[index], result?.result));
      } catch (error) {
        warnings.push(`Task ${chunk[index]} could not be decoded: ${errorMessage(error)}`);
      }
    }

    if (chunkIndex < chunks.length - 1) await sleep(config.requestDelayMs);
  }

  tasks.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  if (options.enrich !== false) {
    const enrichment = await enrichSettledAmounts(endpoint, config, tasks, options);
    warnings.push(...enrichment.warnings);
  }

  return {
    chainId: Number(chainId),
    contract: config.contract,
    usdc: config.usdc,
    endpoint,
    version,
    feeBps,
    nextTaskId,
    tasks,
    warnings,
  };
}

async function enrichSettledAmounts(activeEndpoint, config, tasks, options) {
  const warnings = [];
  const needs = tasks.filter((task) => task.amount === 0n && isTerminal(task.status));
  if (needs.length === 0) return { warnings };

  const cached = options.cache === false ? {} : readAmountCache(config);
  const remaining = [];

  for (const task of needs) {
    const key = task.id.toString();
    const value = cached[key];
    if (typeof value === "string" && /^\d+$/.test(value) && BigInt(value) > 0n) {
      task.originalAmount = BigInt(value);
      task.amountSource = "cache";
    } else {
      remaining.push(task);
    }
  }

  if (remaining.length === 0) return { warnings };

  const endpoints = [activeEndpoint, ...config.rpcUrls.filter((url) => url !== activeEndpoint)];
  let lastError = null;

  for (const endpoint of endpoints) {
    try {
      options.onProgress?.({ phase: "enrich", endpoint, count: remaining.length });
      const amounts = await findOriginalAmounts(endpoint, config, remaining, options);
      const fresh = {};
      for (const [id, amount] of amounts) {
        const task = remaining.find((candidate) => candidate.id === id);
        if (task && amount > 0n) {
          task.originalAmount = amount;
          task.amountSource = "historical";
        }
        if (amount > 0n) fresh[id.toString()] = amount.toString();
      }
      if (options.cache !== false) writeAmountCache(config, { ...cached, ...fresh });
      const missing = remaining.filter((task) => task.originalAmount === 0n);
      if (missing.length > 0) {
        warnings.push(
          `The original amount is unavailable for task(s) ${missing.map((task) => task.id).join(", ")}.`,
        );
      }
      return { warnings };
    } catch (error) {
      lastError = error;
      options.onProgress?.({ phase: "enrich-retry", endpoint, error });
    }
  }

  warnings.push(
    `Could not recover the original amount for ${remaining.length} settled task(s): ${errorMessage(lastError)}`,
  );
  return { warnings };
}

async function findOriginalAmounts(endpoint, config, tasks, options) {
  const latest = Number(await rpcRequest(endpoint, "eth_blockNumber", [], config, options));
  if (!Number.isSafeInteger(latest) || latest < config.fromBlock) {
    throw new RpcError(`Cannot search historical state: latest block ${latest}, fromBlock ${config.fromBlock}`);
  }

  const state = tasks.map((task) => ({ task, low: config.fromBlock, high: latest, middle: latest }));
  let rounds = 0;

  while (true) {
    const active = state.filter((entry) => entry.low < entry.high);
    if (active.length === 0) break;

    for (const entry of active) entry.middle = Math.floor((entry.low + entry.high) / 2);

    const calls = active.map((entry) => ({
      method: "eth_call",
      params: [{ to: config.contract, data: encodeGetTask(entry.task.id) }, toBlockHex(entry.middle)],
    }));
    const results = await rpcBatch(endpoint, calls, config, options);

    for (let index = 0; index < active.length; index++) {
      const entry = active[index];
      const result = results[index];
      if (result?.error) {
        if (isRevert(result.error)) {
          entry.low = entry.middle + 1;
          continue;
        }
        throw new RpcError(
          `Historical read failed at block ${entry.middle}: ${rpcErrorMessage(result.error)}`,
          { code: result.error.code, data: result.error.data },
        );
      }
      const exists =
        typeof result?.result === "string" &&
        result.result !== "0x" &&
        result.result.length >= 2 + 64 * 11;
      if (exists) entry.high = entry.middle;
      else entry.low = entry.middle + 1;
    }

    rounds += 1;
    if (rounds > 64) throw new RpcError("Historical block search did not converge");
    await sleep(config.requestDelayMs);
  }

  const calls = state.map((entry) => ({
    method: "eth_call",
    params: [{ to: config.contract, data: encodeGetTask(entry.task.id) }, toBlockHex(entry.low)],
  }));
  const results = await rpcBatch(endpoint, calls, config, options);
  const amounts = new Map();

  for (let index = 0; index < state.length; index++) {
    const result = results[index];
    if (result?.error) {
      if (isRevert(result.error)) continue;
      throw new RpcError(
        `Historical read failed at block ${state[index].low}: ${rpcErrorMessage(result.error)}`,
        { code: result.error.code, data: result.error.data },
      );
    }
    try {
      const decoded = decodeTask(result?.result);
      if (decoded.amount > 0n) amounts.set(state[index].task.id, decoded.amount);
    } catch {
      // Leave the amount unknown; the card shows "—" instead of a misleading zero.
    }
  }

  return amounts;
}

export async function rpcRequest(endpoint, method, params = [], config = {}, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs || config.timeoutMs || DEFAULT_CONFIG.timeoutMs;
  const response = await postJson(
    endpoint,
    { jsonrpc: "2.0", id: 1, method, params },
    { endpoint, timeoutMs, fetchImpl },
  );
  if (response?.error) throw makeRpcError(response.error, endpoint);
  if (!response || !("result" in response)) {
    throw new RpcError(`RPC returned no result for ${method}`, { endpoint });
  }
  return response.result;
}

export async function rpcBatch(endpoint, calls, config = {}, options = {}) {
  if (!calls || calls.length === 0) return [];
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs || config.timeoutMs || DEFAULT_CONFIG.timeoutMs;
  const payload = calls.map((call, index) => ({
    jsonrpc: "2.0",
    id: index + 1,
    method: call.method,
    params: call.params || [],
  }));

  let response;
  try {
    response = await postJson(endpoint, payload, { endpoint, timeoutMs, fetchImpl });
  } catch (error) {
    if (isBatchUnsupported(error)) return serialCalls(endpoint, calls, config, options);
    throw error;
  }

  if (!Array.isArray(response)) {
    if (response?.error) {
      if (calls.length > 1 && /batch|array/i.test(String(response.error.message || ""))) {
        return serialCalls(endpoint, calls, config, options);
      }
      throw makeRpcError(response.error, endpoint);
    }
    if (calls.length === 1) return [response];
    return serialCalls(endpoint, calls, config, options);
  }

  const byId = new Map();
  for (const item of response) {
    if (item && (typeof item.id === "number" || typeof item.id === "string")) {
      byId.set(String(item.id), item);
    }
  }

  return calls.map((_, index) => {
    const item = byId.get(String(index + 1));
    return item || { jsonrpc: "2.0", id: index + 1, error: { code: -32603, message: "Missing batch response" } };
  });
}

async function serialCalls(endpoint, calls, config, options) {
  if (calls.length > 10) {
    throw new RpcError(
      `This RPC does not support JSON-RPC batching (${calls.length} calls). Try another endpoint with ?rpc=...`,
      { endpoint },
    );
  }
  const results = [];
  for (let index = 0; index < calls.length; index++) {
    const call = calls[index];
    try {
      const result = await rpcRequest(endpoint, call.method, call.params || [], config, options);
      results.push({ jsonrpc: "2.0", id: index + 1, result });
    } catch (error) {
      if (isRateLimit(error)) throw error;
      results.push({
        jsonrpc: "2.0",
        id: index + 1,
        error: { code: error.code, message: error.message, data: error.data },
      });
    }
    if (index < calls.length - 1) await sleep(Math.min(config.requestDelayMs || 100, 100));
  }
  return results;
}

async function postJson(endpoint, payload, { timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });

    const text = await response.text();
    if (!response.ok) {
      const detail = text.replace(/\s+/g, " ").trim().slice(0, 180);
      throw new RpcError(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`, {
        endpoint,
        status: response.status,
      });
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new RpcError(`Invalid JSON from ${hostOf(endpoint)}`, { endpoint });
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new RpcError(`Request to ${hostOf(endpoint)} timed out after ${timeoutMs}ms`, {
        endpoint,
        retryable: true,
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseUintResult(item, label) {
  if (!item || item.error) {
    throw new RpcError(`${label} failed: ${item?.error ? rpcErrorMessage(item.error) : "empty response"}`);
  }
  const value = decodeUint(item.result);
  if (value === null) throw new RpcError(`${label} returned an empty value`);
  return value;
}

function makeRpcError(error, endpoint) {
  return new RpcError(error?.message || `RPC error ${error?.code ?? "unknown"}`, {
    endpoint,
    code: error?.code,
    data: error?.data,
  });
}

function rpcErrorMessage(error) {
  return error?.message || `RPC error ${error?.code ?? "unknown"}`;
}

function isRevert(error) {
  const message = String(error?.message || "").toLowerCase();
  const data = String(error?.data || "").toLowerCase();
  return error?.code === 3 || message.includes("revert") || data.startsWith("0xad0e34ad");
}

export function isRateLimit(error) {
  const message = String(error?.message || "");
  return (
    error?.status === 429 ||
    error?.code === -32005 ||
    error?.code === -32011 ||
    /rate.?limit|too many requests|request limit|quota|capacity/i.test(message)
  );
}

function isBatchUnsupported(error) {
  const message = String(error?.message || "");
  return (
    [400, 415, 422].includes(error?.status) &&
    /batch|array|parse|invalid request/i.test(message)
  );
}

function formatRpcFailure(errors) {
  const lines = errors.map((error) => {
    const host = hostOf(error.endpoint);
    return `• ${host}: ${error.message}${error.rateLimited ? " (rate limited)" : ""}`;
  });
  return [
    "Could not read the SIC contract from any configured Base RPC.",
    ...lines,
    "Retry in a moment, or set a different endpoint with ?rpc=https://your-rpc.example",
  ].join("\n");
}

function hostOf(endpoint) {
  try {
    return new URL(endpoint).host;
  } catch {
    return String(endpoint || "unknown RPC");
  }
}

function errorMessage(error) {
  return error?.message || String(error || "unknown error");
}

function chunkArray(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function toBlockHex(block) {
  return `0x${BigInt(block).toString(16)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* -------------------------------------------------------------------------- */
/* Small local cache for original amounts of settled tasks                     */
/* -------------------------------------------------------------------------- */

function cacheKey(config) {
  return `sic-board:amounts:v1:${config.chainId}:${config.contract.toLowerCase()}`;
}

function readAmountCache(config) {
  try {
    const raw = globalThis.localStorage?.getItem(cacheKey(config));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAmountCache(config, values) {
  try {
    globalThis.localStorage?.setItem(cacheKey(config), JSON.stringify(values));
  } catch {
    // Storage can be unavailable in private modes; the board works without it.
  }
}
