/* BlockVote - front-end logic (ethers v6 + MetaMask) */
const ABI = [
  "function admin() view returns (address)",
  "function phase() view returns (uint8)",
  "function candidateCount() view returns (uint256)",
  "function candidateName(uint256) view returns (string)",
  "function getResults() view returns (string[] names, uint256[] counts)",
  "function winners() view returns (uint256[])",
  "function registeredCount() view returns (uint256)",
  "function committedCount() view returns (uint256)",
  "function revealedCount() view returns (uint256)",
  "function isRegistered(address) view returns (bool)",
  "function commitments(address) view returns (bytes32)",
  "function hasRevealed(address) view returns (bool)",
  "function addCandidate(string)",
  "function registerVoter(address)",
  "function startCommit()", "function startReveal()", "function endElection()",
  "function commitVote(bytes32)",
  "function revealVote(uint256,bytes32)",
  "event CandidateAdded(uint256 indexed id, string name)",
  "event VoterRegistered(address indexed voter)",
  "event PhaseChanged(uint8 newPhase)",
  "event VoteCommitted(address indexed voter)",
  "event VoteRevealed(address indexed voter, uint256 candidateId)"
];
const PHASES = ["Registration", "Commit", "Reveal", "Ended"];
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (a) => a.slice(0, 6) + "..." + a.slice(-4);

let provider, signer, contract, me = "", isAdmin = false, phase = -1, selected = null;
let status = { registered: false, sealed: false, opened: false };

/* ------------------------------------------------------------ console */
function log(msg, type = "info") {
  const line = document.createElement("div");
  line.className = "log " + type;
  const t = new Date().toLocaleTimeString();
  line.innerHTML = `<span class="t">[${t}]</span> ${msg}`;
  $("log").appendChild(line);
  $("log").scrollTop = $("log").scrollHeight;
}
$("clearLog").onclick = () => { $("log").innerHTML = ""; };

/* ------------------------------------------------------------ navigation */
function showTab(name) {
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === "tab-" + name));
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".rail-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
}
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
document.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => showTab(b.dataset.go)));

/* ------------------------------------------------------------ theme */
function setTheme(t) {
  document.body.dataset.theme = t;
  try { localStorage.setItem("theme", t); } catch (e) {}
}
try { setTheme(localStorage.getItem("theme") || "dark"); } catch (e) {}
$("themeBtn").onclick = () => setTheme(document.body.dataset.theme === "dark" ? "light" : "dark");

/* ------------------------------------------------------------ helpers */
const saltKey = () => `salt:${$("addr").value.trim().toLowerCase()}:${me.toLowerCase()}`;

async function send(label, fn) {
  try {
    log(`${label} ...`);
    const tx = await fn();
    const rc = await tx.wait();
    log(`${label} - confirmed in block ${rc.blockNumber} <span class="hash">${short(rc.hash)}</span>`, "ok");
    await refresh();
  } catch (e) {
    log(`${label} failed: ${e.reason || e.shortMessage || e.message}`, "err");
  }
}

function updateControls() {
  const reg = status.registered;
  $("seal").disabled = !(contract && reg && phase === 1 && selected !== null);
  $("open").disabled = !(contract && reg && phase === 2 && status.sealed && !status.opened);
  $("addCand").disabled = !(isAdmin && phase === 0);
  $("addVoter").disabled = !(isAdmin && phase === 0);
  $("startCommit").disabled = !(isAdmin && phase === 0);
  $("startReveal").disabled = !(isAdmin && phase === 1);
  $("endElection").disabled = !(isAdmin && phase === 2);
  $("adminNote").textContent = !contract ? "Connect your wallet first."
    : isAdmin ? "You are signed in as the administrator." : "Connect with the administrator account (Account #0) to use these controls.";
}

function badge(id, label, on) {
  const el = $(id);
  el.textContent = `${label}: ${on ? "Yes" : "No"}`;
  el.className = "badge " + (on ? "yes" : "no");
}

/* ------------------------------------------------------------ connect */
async function connect() {
  if (!window.ethereum) return log("MetaMask was not found in this browser.", "err");
  if (!window.ethers) return log("ethers.js could not be loaded (check the internet connection).", "err");
  try {
    provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send("eth_requestAccounts", []);
    signer = await provider.getSigner();
    me = await signer.getAddress();
    contract = new ethers.Contract($("addr").value.trim(), ABI, signer);
    isAdmin = (await contract.admin()).toLowerCase() === me.toLowerCase();
    $("acct").textContent = short(me);
    $("acctChip").textContent = short(me);
    $("role").textContent = isAdmin ? "Administrator" : "Voter";
    $("sbNet").innerHTML = "&#9679; Connected";
    $("sbNet").className = "online";
    log(`Wallet connected: ${me} (${isAdmin ? "administrator" : "voter"})`, "ok");
    await refresh();
    await loadEvents();
  } catch (e) {
    log("Connection failed: " + (e.reason || e.shortMessage || e.message), "err");
  }
}

/* ------------------------------------------------------------ refresh */
async function refresh() {
  if (!contract) return;
  try {
    phase = Number(await contract.phase());
    $("sbPhase").textContent = "Phase: " + PHASES[phase];
    $("sbBlock").textContent = "Block: " + (await provider.getBlockNumber());
    document.querySelectorAll("#stepper li").forEach((li) => {
      const p = Number(li.dataset.p);
      li.className = p < phase ? "done" : p === phase ? "current" : "";
    });
    $("cReg").textContent = await contract.registeredCount();
    $("cCom").textContent = await contract.committedCount();
    $("cRev").textContent = await contract.revealedCount();

    status = {
      registered: await contract.isRegistered(me),
      sealed: (await contract.commitments(me)) !== ethers.ZeroHash,
      opened: await contract.hasRevealed(me),
    };
    badge("bReg", "Registered", status.registered);
    badge("bCom", "Sealed", status.sealed);
    badge("bRev", "Opened", status.opened);

    const [names, counts] = await contract.getResults();
    renderCandidates(names);
    renderResults(names, counts);
    updateControls();
  } catch (e) {
    log("Refresh failed: " + (e.reason || e.shortMessage || e.message), "err");
  }
}

function renderCandidates(names) {
  const box = $("candList");
  if (!names.length) { box.innerHTML = '<p class="muted">No candidates have been added yet.</p>'; return; }
  box.innerHTML = "";
  names.forEach((n, i) => {
    const el = document.createElement("label");
    el.className = "cand" + (selected === i ? " selected" : "");
    el.innerHTML = `<input type="radio" name="cand" value="${i}" ${selected === i ? "checked" : ""}>
      <span class="avatar">${esc(n.trim().charAt(0).toUpperCase() || "?")}</span>
      <span class="cname">${esc(n)}</span><span class="cid">ID ${i}</span>`;
    el.querySelector("input").onchange = () => { selected = i; renderCandidates(names); updateControls(); };
    box.appendChild(el);
  });
}

function renderResults(names, counts) {
  const ended = phase === 3;
  const total = counts.reduce((a, c) => a + Number(c), 0);
  $("hiddenNote").classList.toggle("hidden", ended);
  const body = $("results").querySelector("tbody");
  body.innerHTML = names.map((n, i) => {
    const v = Number(counts[i]);
    const pct = ended && total ? Math.round((v * 100) / total) : 0;
    return `<tr><td>${i}</td><td>${esc(n)}</td><td>${ended ? v : "hidden"}</td>
      <td class="barcol"><div class="bar"><i style="width:${pct}%"></i></div><small>${ended ? pct + "%" : ""}</small></td></tr>`;
  }).join("");
  const w = $("winner");
  if (ended) {
    contract.winners().then((ids) => {
      w.classList.remove("hidden");
      w.innerHTML = `<b>${ids.length > 1 ? "Tie - winners" : "Winner"}:</b> ` + ids.map((i) => esc(names[Number(i)])).join(", ");
    });
  } else {
    w.classList.add("hidden");
  }
}

/* ------------------------------------------------------------ events */
async function loadEvents() {
  if (!contract) return;
  try {
    const logs = await provider.getLogs({ address: await contract.getAddress(), fromBlock: 0, toBlock: "latest" });
    const rows = logs.reverse().slice(0, 60).map((l) => {
      let p = null;
      try { p = contract.interface.parseLog(l); } catch (e) {}
      const args = p ? p.args.map((a) => (typeof a === "string" && a.startsWith("0x") && a.length === 42 ? short(a) : a.toString())).join(", ") : "";
      return `<tr><td>${l.blockNumber}</td><td>${p ? esc(p.name) : "Unknown"}</td><td>${esc(args)}</td></tr>`;
    });
    $("events").querySelector("tbody").innerHTML = rows.join("") || '<tr><td colspan="3" class="muted">No events yet.</td></tr>';
  } catch (e) {
    log("Could not load events: " + (e.shortMessage || e.message), "err");
  }
}

/* ------------------------------------------------------------ actions */
$("connect").onclick = connect;
$("refresh").onclick = refresh;
$("loadEvents").onclick = loadEvents;

$("seal").onclick = () => send("Sealing vote", async () => {
  const salt = ethers.hexlify(ethers.randomBytes(32));
  const hash = ethers.solidityPackedKeccak256(["uint256", "bytes32", "address"], [BigInt(selected), salt, me]);
  const tx = await contract.commitVote(hash);
  try { localStorage.setItem(saltKey(), JSON.stringify({ id: String(selected), salt })); } catch (e) {}
  return tx;
});
$("open").onclick = () => send("Opening vote", async () => {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(saltKey()) || "null"); } catch (e) {}
  if (!saved) throw new Error("No sealed vote found in this browser");
  return contract.revealVote(BigInt(saved.id), saved.salt);
});
$("addCand").onclick = () => send("Adding candidate", () => contract.addCandidate($("newCand").value.trim()));
$("addVoter").onclick = () => send("Registering voter", () => contract.registerVoter($("newVoter").value.trim()));
$("startCommit").onclick = () => send("Starting Commit phase", () => contract.startCommit());
$("startReveal").onclick = () => send("Starting Reveal phase", () => contract.startReveal());
$("endElection").onclick = () => send("Ending election", () => contract.endElection());

if (window.ethereum && window.ethereum.on) {
  window.ethereum.on("accountsChanged", () => { log("Account changed - reconnecting...", "info"); if (contract) connect(); });
}

/* pre-fill the address when the backend server is running */
fetch("/api/config").then((r) => r.json()).then((c) => { if (c.address) $("addr").value = c.address; }).catch(() => {});

log("BlockVote ready. Paste the contract address and click Connect Wallet.");
updateControls();
