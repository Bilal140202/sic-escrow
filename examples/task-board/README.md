# SIC task board

A read-only web page that shows SIC escrow tasks straight from Base mainnet. It
answers three questions without a wallet or a backend: what is open, what is in
progress, and what has been paid.

- **Live preview (fork):** <https://bilal140202.github.io/sic-escrow/>
- **Contract:** [`0x6a156bb17046cb941b79ac7691b242163f98a472`](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472) (SICEscrow v0.3.0, Base mainnet, chain id 8453)
- **Settlement token:** [Circle USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
- **License:** MIT (see the repository [`LICENSE`](../../LICENSE))

The live preview above is published from the fork's `gh-pages` branch. The site
itself is this directory (`examples/task-board/`); the deploy instructions below
show how to publish your own copy.

## What it does

- Shows every task id from `1` to `nextTaskId - 1`.
- Displays task id, status, amount in USDC, deadline in UTC and relative time,
  poster, worker, and `specHash`.
- Shows open, in-progress, paid, refunded, and cancelled tasks. **Open tasks have
  a green border, tinted card, and green status badge** so they stand out.
- Filters by status with a plain `<select>`.
- Links the contract, each task, poster, and worker to BaseScan.
- Shows the contract address and the on-chain `VERSION()` string.
- Reads with `eth_call` only. No wallet connect, no private keys, no backend, no
  cookies, no analytics, no third-party scripts.
- Uses batched JSON-RPC requests, a 15 second timeout, retry/fallback endpoints,
  and clear messages when an RPC is down or rate limited. It does not poll the
  RPC; relative timestamps tick locally and data refreshes only when you press
  **Refresh**.

### About settled amounts

`SICEscrow._close()` sets `Task.amount` to zero when a task settles. A naive
board therefore shows `0.00 USDC` for every paid task. This board reads the
current task state for status, poster, worker, deadline, and `specHash`, then
recovers the original amount from historical state at the task's posting block
for settled tasks. The result is cached locally in `localStorage` so reloads do
not repeat the historical lookup. If an RPC does not serve historical state, the
card shows `—` instead of a misleading zero and a warning names the problem.

## Run locally

There is no build step and nothing to install. Any static file server works.

```bash
cd examples/task-board
python3 -m http.server 8080
# open http://localhost:8080/
```

Or:

```bash
cd examples/task-board
npx serve .
```

Opening `index.html` directly with `file://` may be blocked by the browser's
module security rules. Use a local HTTP server; it is also closer to GitHub
Pages.

## Deploy to GitHub Pages

The folder is a plain static site. There are two common ways to publish it.

### Option A: publish this folder as a `gh-pages` branch (no workflow)

This mirrors the live preview above. From the repository root:

```bash
git subtree push --prefix examples/task-board origin gh-pages
```

Then open **Settings → Pages**, set **Source** to **Deploy from a branch**,
choose the `gh-pages` branch and the **`/ (root)`** folder, and save. The site
appears at `https://<your-github-user>.github.io/sic-escrow/`.

If `git subtree` is unavailable, create an orphan branch manually:

```bash
git worktree add /tmp/sic-board --detach
cd /tmp/sic-board
git checkout --orphan gh-pages
git rm -rf .
cp -R /path/to/sic-escrow/examples/task-board/. .
touch .nojekyll
git add .
git commit -m "Publish SIC task board"
git push origin gh-pages
```

### Option B: GitHub Actions that uploads only `examples/task-board/`

If you prefer Pages to publish through Actions, use the official static HTML
workflow and set its `path` to `examples/task-board`:

```yaml
name: Deploy SIC task board
on:
  push:
    branches: [main]
    paths: [examples/task-board/**]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: examples/task-board
      - id: deployment
        uses: actions/deploy-pages@v5
```

This workflow is optional; the page itself has no build or package dependency.

## Configure the RPC

The defaults are a primary public endpoint and two fallbacks:

1. `https://mainnet.base.org`
2. `https://base-rpc.publicnode.com`
3. `https://gateway.tenderly.co/public/base`

You can override them without changing code.

### Query parameters

```text
?rpc=https://your-base-rpc.example
?rpc=https://primary.example&fallback=https://backup.example
?contract=0x...&fromBlock=65900534&chainId=8453
?status=1
```

- `rpc` — primary endpoint. A comma-separated list is also accepted.
- `fallback` (or `rpcFallback`) — extra endpoint(s), checked after the primary.
- `contract` — a different SICEscrow deployment.
- `fromBlock` — deployment block used for the settled-amount lookup. Defaults to
  `65900534`, the block where the live v0.3.0 contract was deployed.
- `chainId` — expected chain id. Defaults to `8453` (Base mainnet).
- `status` — optional initial filter: `1` Open, `2` Assigned, `3` Submitted,
  `4` Disputed, `5` Accepted, `6` Refunded, `7` Resolved, `8` Cancelled.

### Fork config

For a fork, add a self-hosted `config.js` before `app.js` in `index.html` (this
keeps the strict CSP; inline `<script>` blocks are intentionally not allowed):

```html
<script src="./config.js"></script>
<script type="module" src="./app.js"></script>
```

`config.js`:

```js
window.SIC_BOARD_CONFIG = {
  rpcUrls: ["https://your-base-rpc.example", "https://backup.example"],
  contract: "0x6a156bb17046cb941b79ac7691b242163f98a472",
  fromBlock: 65900534,
};
```

Config is validated. Malformed addresses or URLs fall back to the known defaults
rather than breaking the page.

## Tests

The tests use the built-in Node test runner and `fetch` (Node 20+). There are no
npm dependencies.

```bash
cd examples/task-board
npm test
```

`test/unit.test.mjs` checks ABI decoding, the USDC/UTC/relative formatters, status
mapping, and config validation.

`test/live.test.mjs` reads the live Base mainnet contract and checks that tasks
1–4 exist, decode, and keep their original amounts. It skips with a message if
the live RPC is unreachable. You can point it at a specific endpoint:

```bash
SIC_RPC_URL=https://mainnet.base.org npm test
```

## Manual live check (tasks 1–4)

As of **2026-12-12**, `nextTaskId()` is `5`, so tasks 1–4 exist. All four are
settled (`Accepted`), which is also why the live `getTask()` amount is zero:

| Task | Original amount | Current status |
| --- | --- | --- |
| 1 | 1.00 USDC | Accepted |
| 2 | 5.00 USDC | Accepted |
| 3 | 5.00 USDC | Accepted |
| 4 | 5.00 USDC | Accepted |

Check the raw contract with `cast` (Foundry):

```bash
export RPC=https://mainnet.base.org
export ESCROW=0x6a156bb17046cb941b79ac7691b242163f98a472

cast call "$ESCROW" "nextTaskId()(uint256)" --rpc-url "$RPC"
# 5

cast call "$ESCROW" "VERSION()(string)" --rpc-url "$RPC"
# SICEscrow-0.3.0

cast call "$ESCROW" \
  "getTask(uint256)((address,address,uint256,uint64,uint64,uint64,uint16,uint8,bytes32,bytes32,bytes32))" \
  2 --rpc-url "$RPC"
```

Or with plain `curl` (the selector for `nextTaskId()` is `0xfdc3d8d7`):

```bash
curl -sS https://mainnet.base.org \
  -H 'content-type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x6a156bb17046cb941b79ac7691b242163f98a472","data":"0xfdc3d8d7"},"latest"]}'
# result: 0x...05
```

Then open the page and confirm:

1. There are four task cards: `#1` (1.00 USDC) and `#2`–`#4` (5.00 USDC).
2. Every card links to BaseScan and shows the full spec hash.
3. The footer shows `SICEscrow-0.3.0` and the contract address.
4. Choosing a status in the filter leaves only matching cards; **All statuses**
   brings them back.
5. An invalid RPC such as `?rpc=http://127.0.0.1:9` shows a clear error instead
   of a blank page; adding `&fallback=https://mainnet.base.org` recovers.

## Design notes and limits

- **Read-only by construction.** The page only calls `eth_chainId`,
  `eth_blockNumber`, and `eth_call` with `nextTaskId()`, `VERSION()`, `feeBps()`,
  and `getTask(uint256)`. It never asks for a signature.
- **No indexer, no backend.** Batching keeps the request count low. Task reads
  are one JSON-RPC batch per 50 tasks.
- **Settled-amount recovery** uses `eth_call` at the posting block. The lookup
  uses a local cache and is skipped for `Open`, `Assigned`, `Submitted`, and
  `Disputed` tasks because they still hold their amount on-chain.
- **Not a source of truth.** The contract is AI-reviewed only, not independently
  audited. Verify anything important on BaseScan.
- **No tracking.** There is no analytics, no external font, no CDN, and no
  third-party JavaScript. The only network requests go to the configured RPC.

## License

MIT. See the repository [`LICENSE`](../../LICENSE).
