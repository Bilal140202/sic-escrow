// SPDX-License-Identifier: MIT
import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_CONFIG, loadBoard } from "../sic.js";

const rpcUrls = process.env.SIC_RPC_URL ? [process.env.SIC_RPC_URL] : DEFAULT_CONFIG.rpcUrls;

test(
  "live Base mainnet: tasks 1-4 exist, decode, and keep their original amounts",
  { timeout: 180_000 },
  async (t) => {
    let board;
    try {
      board = await loadBoard({
        rpcUrls,
        cache: false,
        timeoutMs: 20_000,
        retries: 2,
      });
    } catch (error) {
      t.skip(`live RPC unavailable: ${error.message}`);
      return;
    }

    assert.equal(board.chainId, 8453, "chain id is Base mainnet");
    assert.equal(board.version, "SICEscrow-0.3.0");
    assert.ok(board.nextTaskId >= 5n, "nextTaskId is at least 5");

    if (board.warnings.some((warning) => /Could not recover|original amount is unavailable/.test(warning))) {
      t.skip(`live RPC could not serve historical state: ${board.warnings.join("; ")}`);
      return;
    }

    for (const id of [1n, 2n, 3n, 4n]) {
      const task = board.tasks.find((candidate) => candidate.id === id);
      assert.ok(task, `task ${id} exists`);
      assert.ok(task.status >= 1 && task.status <= 8, `task ${id} has a known status`);
      assert.match(task.poster, /^0x[0-9a-f]{40}$/);
      assert.match(task.specHash, /^0x[0-9a-f]{64}$/);
      assert.ok(task.originalAmount > 0n, `task ${id} original amount is known`);
    }

    // These tasks are settled, so the live Task.amount is zero. The board
    // recovers the posting amount from historical state.
    const byId = new Map(board.tasks.map((task) => [task.id, task]));
    assert.equal(byId.get(1n).originalAmount, 1_000_000n);
    assert.equal(byId.get(2n).originalAmount, 5_000_000n);
    assert.equal(byId.get(3n).originalAmount, 5_000_000n);
    assert.equal(byId.get(4n).originalAmount, 5_000_000n);

    for (const task of [byId.get(1n), byId.get(2n), byId.get(3n), byId.get(4n)]) {
      assert.equal(task.amount, 0n, `task ${task.id} is settled on-chain`);
      assert.equal(task.amountSource, "historical");
    }
  },
);
