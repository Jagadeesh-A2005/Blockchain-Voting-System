// Backend for the Blockchain-Based Voting System.
// - serves the web interface (../frontend)
// - exposes read-only JSON APIs that read the election state from the blockchain
// Votes are signed in the voter's own wallet (MetaMask), so the server never holds private keys.

const path = require("path");
const fs = require("fs");
const express = require("express");
const { ethers } = require("ethers");

const PORT = process.env.PORT || 3000;
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const ROOT = path.join(__dirname, "..");
const PHASES = ["Registration", "Commit", "Reveal", "Ended"];

function loadAddress() {
  if (process.env.CONTRACT_ADDRESS) return process.env.CONTRACT_ADDRESS;
  const file = path.join(ROOT, "deployment.json");
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")).address;
  return null;
}

function loadAbi() {
  const file = path.join(ROOT, "artifacts", "contracts", "Voting.sol", "Voting.json");
  if (!fs.existsSync(file)) throw new Error("Contract ABI not found. Run: npx hardhat compile");
  return JSON.parse(fs.readFileSync(file, "utf8")).abi;
}

const provider = new ethers.JsonRpcProvider(RPC_URL);

function getContract() {
  const address = loadAddress();
  if (!address) throw new Error("No contract address. Run: npm run deploy:local");
  return new ethers.Contract(address, loadAbi(), provider);
}

const app = express();
app.use(express.json());

// wraps an async handler so errors come back as JSON
const api = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message });
  }
};

app.get("/api/config", api(async () => ({ address: loadAddress(), rpcUrl: RPC_URL, chainId: 31337 })));

app.get("/api/status", api(async () => {
  const c = getContract();
  const [admin, phase, registered, committed, revealed, candidates] = await Promise.all([
    c.admin(), c.phase(), c.registeredCount(), c.committedCount(), c.revealedCount(), c.candidateCount(),
  ]);
  return {
    address: await c.getAddress(),
    admin,
    phase: Number(phase),
    phaseName: PHASES[Number(phase)],
    registered: Number(registered),
    sealed: Number(committed),
    opened: Number(revealed),
    candidates: Number(candidates),
  };
}));

app.get("/api/candidates", api(async () => {
  const c = getContract();
  const [names] = await c.getResults();
  return names.map((name, id) => ({ id, name }));
}));

// vote counts are zero on-chain until the election has ended
app.get("/api/results", api(async () => {
  const c = getContract();
  const phase = Number(await c.phase());
  const [names, counts] = await c.getResults();
  const out = {
    phase,
    phaseName: PHASES[phase],
    ended: phase === 3,
    results: names.map((name, id) => ({ id, name, votes: Number(counts[id]) })),
  };
  if (phase === 3) out.winners = (await c.winners()).map(Number);
  return out;
}));

app.get("/api/voter/:address", api(async (req) => {
  const address = req.params.address;
  if (!ethers.isAddress(address)) throw new Error("Invalid wallet address");
  const c = getContract();
  const [registered, commitment, revealed] = await Promise.all([
    c.isRegistered(address), c.commitments(address), c.hasRevealed(address),
  ]);
  return { address, registered, sealed: commitment !== ethers.ZeroHash, opened: revealed };
}));

// latest on-chain events (audit trail)
app.get("/api/events", api(async () => {
  const c = getContract();
  const logs = await provider.getLogs({ address: await c.getAddress(), fromBlock: 0, toBlock: "latest" });
  return logs.slice(-50).reverse().map((log) => {
    const parsed = c.interface.parseLog(log);
    return {
      block: log.blockNumber,
      event: parsed ? parsed.name : "Unknown",
      args: parsed ? parsed.args.map((a) => a.toString()) : [],
      tx: log.transactionHash,
    };
  });
}));

app.use(express.static(path.join(ROOT, "frontend")));

app.listen(PORT, () => {
  console.log(`Voting backend running at http://localhost:${PORT}`);
  console.log(`Blockchain RPC: ${RPC_URL}`);
  console.log(`Contract: ${loadAddress() || "not deployed yet (run npm run deploy:local)"}`);
});
