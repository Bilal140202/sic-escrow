/**
 * SIC task board — read-only UI.
 *
 * No wallet, no keys, no backend, no tracking. All reads are eth_call /
 * batch JSON-RPC requests made directly from the browser.
 * SPDX-License-Identifier: MIT
 */

import {
  formatRelative,
  formatUsdc,
  formatUtc,
  isTerminal,
  loadBoard,
  normalizeConfig,
  statusGroup,
  statusName,
  ZERO_ADDRESS,
} from "./sic.js";

const BASESCAN = "https://basescan.org";
const RELATIVE_TICK_MS = 30_000;

const elements = {
  contractLink: document.getElementById("contract-link"),
  usdcLink: document.getElementById("usdc-link"),
  version: document.getElementById("version"),
  rpcInfo: document.getElementById("rpc-info"),
  refresh: document.getElementById("refresh"),
  filter: document.getElementById("status-filter"),
  tasks: document.getElementById("tasks"),
  empty: document.getElementById("empty"),
  count: document.getElementById("result-count"),
  summary: document.getElementById("summary"),
  notice: document.getElementById("notice"),
  loadStatus: document.getElementById("load-status"),
  updated: document.getElementById("updated"),
  footer: document.getElementById("footer-meta"),
};

const state = {
  board: null,
  tasks: [],
  filter: "all",
  loading: false,
  updatedAt: null,
};

const config = resolvePageConfig();

init();

function init() {
  updateStaticLinks(config);
  const initialStatus = new URLSearchParams(window.location.search).get("status");
  if (initialStatus && [...elements.filter.options].some((option) => option.value === initialStatus)) {
    state.filter = initialStatus;
    elements.filter.value = initialStatus;
  }
  elements.filter.addEventListener("change", () => {
    state.filter = elements.filter.value;
    renderTasks();
  });
  elements.refresh.addEventListener("click", () => load());
  load();
  setInterval(updateRelativeTimes, RELATIVE_TICK_MS);
}

function resolvePageConfig() {
  const params = new URLSearchParams(window.location.search);
  const windowConfig = window.SIC_BOARD_CONFIG || {};
  const rpc = params.get("rpc");
  const fallback = params.get("fallback") || params.get("rpcFallback");

  return normalizeConfig({
    ...windowConfig,
    ...(rpc
      ? {
          rpcUrls: [rpc, ...(fallback ? [fallback] : [])],
          fallbackRpcUrls: windowConfig.fallbackRpcUrls || [],
        }
      : {}),
    ...(params.get("contract") ? { contract: params.get("contract") } : {}),
    ...(params.get("fromBlock") ? { fromBlock: params.get("fromBlock") } : {}),
    ...(params.get("chainId") ? { chainId: params.get("chainId") } : {}),
  });
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  elements.refresh.disabled = true;
  elements.refresh.textContent = "Refreshing…";
  hideNotice();
  setLoadStatus("Connecting to Base mainnet…");

  try {
    const board = await loadBoard({
      ...config,
      onProgress: (progress) => {
        if (progress.phase === "connect") {
          setLoadStatus(`Reading from ${hostOf(progress.endpoint)}…`);
        } else if (progress.phase === "enrich") {
          setLoadStatus(`Recovering original amounts for ${progress.count} settled task(s)…`);
        } else if (progress.phase === "enrich-retry") {
          setLoadStatus(`Trying ${hostOf(progress.endpoint)} for historical state…`);
        } else if (progress.phase === "retry") {
          setLoadStatus(`RPC unavailable, trying another endpoint…`);
        }
      },
    });

    state.board = board;
    state.tasks = board.tasks;
    state.updatedAt = new Date();

    updateStaticLinks(board);
    renderSummary();
    renderTasks();
    updateFooter();
    setLoadStatus("");

    if (board.warnings.length > 0) {
      showNotice("warning", board.warnings.join("\n"));
    }
  } catch (error) {
    setLoadStatus("");
    showNotice("error", error?.message || String(error));
  } finally {
    state.loading = false;
    elements.refresh.disabled = false;
    elements.refresh.textContent = "Refresh";
  }
}

function renderSummary() {
  const tasks = state.tasks;
  const open = tasks.filter((task) => task.status === 1).length;
  const progress = tasks.filter((task) => task.status >= 2 && task.status <= 4).length;
  const paid = tasks.filter((task) => task.status === 5 || task.status === 7).length;
  const locked = tasks
    .filter((task) => !isTerminal(task.status))
    .reduce((sum, task) => sum + task.amount, 0n);
  const paidVolume = tasks
    .filter((task) => task.status === 5 || task.status === 7)
    .reduce((sum, task) => sum + (task.originalAmount > 0n ? task.originalAmount : 0n), 0n);

  elements.summary.replaceChildren(
    stat(tasks.length, tasks.length === 1 ? "task" : "tasks"),
    stat(open, "open", "open"),
    stat(progress, "in progress", "progress"),
    stat(paid, "paid", "paid"),
    stat(`${formatUsdc(locked)} USDC`, "currently locked", "locked"),
    stat(`${formatUsdc(paidVolume)} USDC`, "paid volume", "paid"),
  );
}

function stat(value, label, tone) {
  const node = document.createElement("div");
  node.className = `stat${tone ? ` stat--${tone}` : ""}`;
  const valueNode = document.createElement("span");
  valueNode.className = "stat-value";
  valueNode.textContent = String(value);
  const labelNode = document.createElement("span");
  labelNode.className = "stat-label";
  labelNode.textContent = label;
  node.append(valueNode, labelNode);
  return node;
}

function renderTasks() {
  const visible =
    state.filter === "all"
      ? state.tasks
      : state.tasks.filter((task) => String(task.status) === state.filter);

  elements.tasks.replaceChildren(...visible.map(renderTask), elements.empty);
  elements.empty.hidden = visible.length > 0;
  elements.count.textContent =
    state.tasks.length === 0
      ? "No tasks yet"
      : `${visible.length} of ${state.tasks.length} task${state.tasks.length === 1 ? "" : "s"} shown`;

  if (visible.length === 0 && state.tasks.length > 0) {
    elements.empty.textContent = "No tasks match this status filter.";
  } else if (state.tasks.length === 0) {
    elements.empty.textContent = "The contract has no tasks yet.";
  }
}

function renderTask(task) {
  const group = statusGroup(task.status);
  const amount = task.originalAmount > 0n ? task.originalAmount : task.amount;
  const amountKnown = amount > 0n;
  const worker = task.worker && task.worker !== ZERO_ADDRESS ? task.worker : null;
  const taskUrl = `${BASESCAN}/address/${state.board?.contract || config.contract}#readContract`;

  const article = document.createElement("article");
  article.className = `task task--${group}${task.status === 1 ? " task--open" : ""}`;
  article.dataset.status = String(task.status);

  const header = document.createElement("header");
  header.className = "task-head";

  const idBlock = document.createElement("div");
  idBlock.className = "task-id";
  const idLabel = document.createElement("span");
  idLabel.className = "task-id-label";
  idLabel.textContent = "Task";
  const idLink = document.createElement("a");
  idLink.href = taskUrl;
  idLink.target = "_blank";
  idLink.rel = "noopener noreferrer";
  idLink.textContent = `#${task.id}`;
  idLink.title = `View SICEscrow on BaseScan (task ${task.id})`;
  idBlock.append(idLabel, idLink);

  const badge = document.createElement("span");
  badge.className = `status status--${group}`;
  const dot = document.createElement("span");
  dot.className = "status-dot";
  dot.setAttribute("aria-hidden", "true");
  const badgeText = document.createElement("span");
  badgeText.textContent = statusName(task.status);
  badge.append(dot, badgeText);

  const amountBlock = document.createElement("div");
  amountBlock.className = "task-amount";
  const amountValue = document.createElement("span");
  amountValue.className = "amount-value";
  amountValue.textContent = amountKnown ? formatUsdc(amount) : "—";
  if (!amountKnown) amountValue.title = "The RPC did not return historical state for this settled task.";
  const amountUnit = document.createElement("span");
  amountUnit.className = "amount-unit";
  amountUnit.textContent = "USDC";
  const amountLabel = document.createElement("span");
  amountLabel.className = "amount-label";
  amountLabel.textContent = amountLabelFor(task.status);
  amountBlock.append(amountValue, amountUnit, amountLabel);

  header.append(idBlock, badge, amountBlock);

  const meta = document.createElement("dl");
  meta.className = "task-meta";

  meta.append(
    metaRow(
      "Deadline",
      timeCell(task.deadline),
    ),
    metaRow("Poster", addressCell(task.poster)),
    metaRow("Worker", worker ? addressCell(worker) : dashCell()),
    metaRow("Spec hash", codeCell(task.specHash, "spec-hash")),
  );

  const footer = document.createElement("footer");
  footer.className = "task-foot";
  const scanLink = document.createElement("a");
  scanLink.href = taskUrl;
  scanLink.target = "_blank";
  scanLink.rel = "noopener noreferrer";
  scanLink.textContent = "View on BaseScan";
  const scanHint = document.createElement("span");
  scanHint.className = "task-foot-hint";
  scanHint.textContent = `task ${task.id} · ${statusName(task.status)}`;
  footer.append(scanLink, scanHint);

  article.append(header, meta, footer);
  return article;
}

function amountLabelFor(status) {
  if (status >= 1 && status <= 4) return "locked amount";
  if (status === 5 || status === 7) return "paid amount";
  if (status === 6) return "refunded amount";
  if (status === 8) return "cancelled amount";
  return "amount";
}

function metaRow(label, valueNode) {
  const row = document.createElement("div");
  row.className = "meta-row";
  const term = document.createElement("dt");
  term.textContent = label;
  const description = document.createElement("dd");
  description.append(valueNode);
  row.append(term, description);
  return row;
}

function timeCell(timestamp) {
  const wrapper = document.createElement("span");
  wrapper.className = "deadline";
  const time = document.createElement("time");
  time.dateTime = new Date(timestamp * 1000).toISOString();
  time.textContent = formatUtc(timestamp);
  const relative = document.createElement("span");
  relative.className = "relative";
  relative.dataset.relativeFor = String(timestamp);
  relative.textContent = `(${formatRelative(timestamp)})`;
  if (timestamp * 1000 < Date.now()) relative.classList.add("is-past");
  wrapper.append(time, relative);
  return wrapper;
}

function addressCell(address) {
  const link = document.createElement("a");
  link.className = "mono address";
  link.href = `${BASESCAN}/address/${address}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = address;
  link.title = address;
  link.setAttribute("aria-label", `Address ${address} on BaseScan`);
  return link;
}

function codeCell(value, className) {
  const code = document.createElement("code");
  code.className = `mono ${className || ""}`.trim();
  code.textContent = value;
  code.title = value;
  return code;
}

function dashCell() {
  const dash = document.createElement("span");
  dash.className = "muted";
  dash.textContent = "—";
  return dash;
}

function updateStaticLinks(board) {
  const contract = board?.contract || config.contract;
  const usdc = board?.usdc || config.usdc;

  elements.contractLink.href = `${BASESCAN}/address/${contract}`;
  elements.contractLink.textContent = contract;
  elements.contractLink.title = contract;

  elements.usdcLink.href = `${BASESCAN}/address/${usdc}`;
  elements.usdcLink.textContent = usdc;
  elements.usdcLink.title = usdc;

  elements.version.textContent = board?.version ? `Version ${board.version}` : "Version —";
}

function updateFooter() {
  const board = state.board;
  if (!board) return;
  const fallback = board.endpoint !== config.rpcUrls[0];
  elements.rpcInfo.textContent = `RPC ${hostOf(board.endpoint)}${fallback ? " (fallback)" : ""}`;
  elements.rpcInfo.title = board.endpoint;
  elements.updated.textContent = `Updated ${formatUtc(Math.floor(state.updatedAt.getTime() / 1000))}`;
  elements.footer.textContent =
    board.feeBps == null
      ? "Read-only · no wallet · no keys · no backend · no tracking"
      : `Fee ${(board.feeBps / 100).toFixed(2)}% · read-only · no wallet · no keys · no backend · no tracking`;
}

function updateRelativeTimes() {
  for (const node of document.querySelectorAll("[data-relative-for]")) {
    const timestamp = Number(node.dataset.relativeFor);
    node.textContent = `(${formatRelative(timestamp)})`;
    node.classList.toggle("is-past", timestamp * 1000 < Date.now());
  }
}

function setLoadStatus(message) {
  elements.loadStatus.textContent = message;
  elements.loadStatus.hidden = !message;
}

function showNotice(kind, message) {
  elements.notice.className = `notice notice--${kind}`;
  elements.notice.textContent = message;
  elements.notice.hidden = false;
}

function hideNotice() {
  elements.notice.hidden = true;
  elements.notice.textContent = "";
}

function hostOf(endpoint) {
  try {
    return new URL(endpoint).host;
  } catch {
    return String(endpoint || "RPC");
  }
}
