// SPDX-License-Identifier: MIT
import test from "node:test";
import assert from "node:assert/strict";

import {
  decodeString,
  decodeTask,
  encodeGetTask,
  formatRelative,
  formatUsdc,
  formatUtc,
  isTerminal,
  normalizeConfig,
  normalizeRpcUrls,
  parseTask,
  statusGroup,
  statusName,
} from "../sic.js";

const word = (hex) => String(hex).replace(/^0x/, "").padStart(64, "0");

// A fixture shaped exactly like getTask(2) at its posting block on Base mainnet.
const TASK_FIXTURE =
  "0x" +
  [
    word("bfca846b085c94c490488d036735ce903da2faaa"),
    word("93be7f04de2fd79379f910f598d13e16e5d8e867"),
    word("4c4b40"), // 5 USDC
    word("6b26a3c8"),
    word("6b142ef1"),
    word("6b1501df"),
    word("0032"), // 50 bps
    word("01"), // Open
    "7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a",
    "7ff7d7878268920781af7213f65deda0beedab8d3722d47457fbb5977e1a7970",
    word("00"),
  ].join("");

test("ABI selector and uint256 encoding match the live contract", () => {
  assert.equal(encodeGetTask(1n), `0x1d65e77e${word("01")}`);
  assert.equal(encodeGetTask(5), `0x1d65e77e${word("05")}`);
});

test("decodeTask reads the SICEscrow.Task tuple", () => {
  const task = decodeTask(TASK_FIXTURE);
  assert.equal(task.poster, "0xbfca846b085c94c490488d036735ce903da2faaa");
  assert.equal(task.worker, "0x93be7f04de2fd79379f910f598d13e16e5d8e867");
  assert.equal(task.amount, 5_000_000n);
  assert.equal(task.deadline, 1_797_694_408);
  assert.equal(task.postedAt, 1_796_484_849);
  assert.equal(task.submittedAt, 1_796_538_847);
  assert.equal(task.feeBpsSnapshot, 50);
  assert.equal(task.status, 1);
  assert.equal(task.specHash, "0x7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a");
  assert.equal(task.resultHash, "0x7ff7d7878268920781af7213f65deda0beedab8d3722d47457fbb5977e1a7970");
});

test("parseTask marks current and settled amounts", () => {
  const openTask = parseTask(2, TASK_FIXTURE);
  assert.equal(openTask.id, 2n);
  assert.equal(openTask.originalAmount, 5_000_000n);
  assert.equal(openTask.amountSource, "current");

  const settledFixture =
    "0x" +
    [
      word("bfca846b085c94c490488d036735ce903da2faaa"),
      word("93be7f04de2fd79379f910f598d13e16e5d8e867"),
      word("00"), // amount zeroed by _close()
      word("6b26a3c8"),
      word("6b142ef1"),
      word("6b1501df"),
      word("0032"),
      word("05"), // Accepted
      "7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a",
      "7ff7d7878268920781af7213f65deda0beedab8d3722d47457fbb5977e1a7970",
      word("00"),
    ].join("");
  const settledTask = parseTask(2, settledFixture);
  assert.equal(settledTask.amount, 0n);
  assert.equal(settledTask.originalAmount, 0n);
  assert.equal(settledTask.amountSource, "unknown");
  assert.equal(isTerminal(settledTask.status), true);
});

test("decodeString reads the VERSION() string", () => {
  const text = "SICEscrow-0.3.0";
  const data = Buffer.from(text, "utf8").toString("hex");
  const encoded = `0x${word("20")}${word((data.length / 2).toString(16))}${data.padEnd(64, "0")}`;
  assert.equal(decodeString(encoded), text);
});

test("USDC amounts use six decimals", () => {
  assert.equal(formatUsdc(5_000_000n), "5.00");
  assert.equal(formatUsdc(1_000_000n), "1.00");
  assert.equal(formatUsdc(4_975_000n), "4.975");
  assert.equal(formatUsdc(123_456_789n), "123.456789");
  assert.equal(formatUsdc(0n), "0.00");
  assert.equal(formatUsdc("1000000"), "1.00");
});

test("deadlines render in UTC and relative time", () => {
  assert.equal(formatUtc(1_797_694_408), "2026-12-19 15:33 UTC");
  const sixDaysBefore = (1_797_694_408 - 6 * 86_400) * 1000;
  assert.equal(formatRelative(1_797_694_408, sixDaysBefore), "in 6 days");
  assert.equal(formatRelative(1_797_694_408, (1_797_694_408 + 3_600) * 1000), "1 hour ago");
});

test("status names and visual groups", () => {
  assert.equal(statusName(1), "Open");
  assert.equal(statusName(5), "Accepted");
  assert.equal(statusGroup(1), "open");
  assert.equal(statusGroup(2), "progress");
  assert.equal(statusGroup(5), "paid");
  assert.equal(statusGroup(8), "closed");
});

test("RPC config keeps a default and deduplicates endpoints", () => {
  assert.deepEqual(normalizeRpcUrls("https://a.example,https://a.example,https://b.example"), [
    "https://a.example",
    "https://b.example",
  ]);
  assert.deepEqual(normalizeRpcUrls("not a url"), [
    "https://mainnet.base.org",
    "https://base-rpc.publicnode.com",
    "https://gateway.tenderly.co/public/base",
  ]);
  const config = normalizeConfig({ contract: "nope", fromBlock: "nope", rpcUrls: "https://a.example" });
  assert.equal(config.contract, "0x6a156bb17046cb941b79ac7691b242163f98a472");
  assert.equal(config.fromBlock, 65_900_534);
  assert.deepEqual(config.rpcUrls, ["https://a.example"]);
});
