const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const Phase = { Registration: 0n, Commit: 1n, Reveal: 2n, Ended: 3n };

const newSalt = () => ethers.hexlify(ethers.randomBytes(32));
const commitment = (id, salt, addr) =>
  ethers.solidityPackedKeccak256(["uint256", "bytes32", "address"], [id, salt, addr]);

async function deployFixture() {
  const [admin, v1, v2, v3, outsider] = await ethers.getSigners();
  const voting = await ethers.deployContract("Voting");
  await voting.waitForDeployment();
  return { voting, admin, v1, v2, v3, outsider };
}

// two candidates and three registered voters, still in the Registration phase
async function readyFixture() {
  const f = await deployFixture();
  await f.voting.addCandidate("Alice");
  await f.voting.addCandidate("Bob");
  for (const v of [f.v1, f.v2, f.v3]) await f.voting.registerVoter(v.address);
  return f;
}

async function commitPhaseFixture() {
  const f = await readyFixture();
  await f.voting.startCommit();
  return f;
}

describe("Voting (commit-reveal)", function () {
  it("1. only the administrator can manage candidates, voters and phases", async function () {
    const { voting, outsider } = await loadFixture(deployFixture);
    const asOutsider = voting.connect(outsider);
    await expect(asOutsider.addCandidate("X")).to.be.revertedWithCustomError(voting, "NotAdmin");
    await expect(asOutsider.registerVoter(outsider.address)).to.be.revertedWithCustomError(voting, "NotAdmin");
    await expect(asOutsider.startCommit()).to.be.revertedWithCustomError(voting, "NotAdmin");
    await expect(asOutsider.startReveal()).to.be.revertedWithCustomError(voting, "NotAdmin");
    await expect(asOutsider.endElection()).to.be.revertedWithCustomError(voting, "NotAdmin");
  });

  it("2. the election needs at least two candidates before voting can start", async function () {
    const { voting } = await loadFixture(deployFixture);
    await expect(voting.startCommit()).to.be.revertedWithCustomError(voting, "TooFewCandidates");
    await voting.addCandidate("Alice");
    await expect(voting.startCommit()).to.be.revertedWithCustomError(voting, "TooFewCandidates");
    await voting.addCandidate("Bob");
    await voting.startCommit();
    expect(await voting.phase()).to.equal(Phase.Commit);
  });

  it("3. duplicate and zero-address voter registration is rejected", async function () {
    const { voting, v1 } = await loadFixture(deployFixture);
    await voting.registerVoter(v1.address);
    await expect(voting.registerVoter(v1.address)).to.be.revertedWithCustomError(voting, "AlreadyRegistered");
    await expect(voting.registerVoter(ethers.ZeroAddress)).to.be.revertedWithCustomError(voting, "ZeroAddress");
  });

  it("4. an unregistered wallet cannot commit a vote", async function () {
    const { voting, outsider } = await loadFixture(commitPhaseFixture);
    const c = commitment(0n, newSalt(), outsider.address);
    await expect(voting.connect(outsider).commitVote(c)).to.be.revertedWithCustomError(voting, "NotRegistered");
  });

  it("5. phases move forward one step at a time and cannot be skipped or reversed", async function () {
    const { voting } = await loadFixture(readyFixture);
    await expect(voting.startReveal()).to.be.revertedWithCustomError(voting, "WrongPhase");
    await expect(voting.endElection()).to.be.revertedWithCustomError(voting, "WrongPhase");
    await voting.startCommit();
    await expect(voting.startCommit()).to.be.revertedWithCustomError(voting, "WrongPhase");
    await voting.startReveal();
    expect(await voting.phase()).to.equal(Phase.Reveal);
    await expect(voting.startCommit()).to.be.revertedWithCustomError(voting, "WrongPhase");
    await voting.endElection();
    expect(await voting.phase()).to.equal(Phase.Ended);
  });

  it("6. the full commit-reveal flow counts every vote", async function () {
    const { voting, v1, v2, v3 } = await loadFixture(commitPhaseFixture);
    const picks = [[v1, 0n], [v2, 0n], [v3, 1n]];
    const salts = picks.map(() => newSalt());
    for (let i = 0; i < picks.length; i++) {
      await voting.connect(picks[i][0]).commitVote(commitment(picks[i][1], salts[i], picks[i][0].address));
    }
    await voting.startReveal();
    for (let i = 0; i < picks.length; i++) {
      await voting.connect(picks[i][0]).revealVote(picks[i][1], salts[i]);
    }
    await voting.endElection();
    const [names, counts] = await voting.getResults();
    expect(Array.from(names)).to.deep.equal(["Alice", "Bob"]);
    expect(counts.map(Number)).to.deep.equal([2, 1]);
    expect((await voting.winners()).map(Number)).to.deep.equal([0]);
    expect(await voting.committedCount()).to.equal(3n);
    expect(await voting.revealedCount()).to.equal(3n);
  });

  it("7. results stay hidden (zero) until the election has ended", async function () {
    const { voting, v1 } = await loadFixture(commitPhaseFixture);
    const salt = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, salt, v1.address));
    await voting.startReveal();
    await voting.connect(v1).revealVote(0n, salt);
    let [, counts] = await voting.getResults();
    expect(counts.map(Number)).to.deep.equal([0, 0]);
    await expect(voting.winners()).to.be.revertedWithCustomError(voting, "WrongPhase");
    await voting.endElection();
    [, counts] = await voting.getResults();
    expect(counts.map(Number)).to.deep.equal([1, 0]);
  });

  it("8. a voter cannot reveal (vote) twice", async function () {
    const { voting, v1 } = await loadFixture(commitPhaseFixture);
    const salt = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, salt, v1.address));
    await voting.startReveal();
    await voting.connect(v1).revealVote(0n, salt);
    await expect(voting.connect(v1).revealVote(0n, salt)).to.be.revertedWithCustomError(voting, "AlreadyRevealed");
  });

  it("9. a commitment can be changed until the Commit phase closes", async function () {
    const { voting, v1 } = await loadFixture(commitPhaseFixture);
    const s1 = newSalt();
    const s2 = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, s1, v1.address));
    await voting.connect(v1).commitVote(commitment(1n, s2, v1.address));
    expect(await voting.committedCount()).to.equal(1n);
    await voting.startReveal();
    await expect(voting.connect(v1).commitVote(commitment(0n, s1, v1.address)))
      .to.be.revertedWithCustomError(voting, "WrongPhase");
    await expect(voting.connect(v1).revealVote(0n, s1)).to.be.revertedWithCustomError(voting, "HashMismatch");
    await voting.connect(v1).revealVote(1n, s2);
  });

  it("10. a wrong salt or wrong candidate fails at reveal", async function () {
    const { voting, v1 } = await loadFixture(commitPhaseFixture);
    const salt = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, salt, v1.address));
    await voting.startReveal();
    await expect(voting.connect(v1).revealVote(0n, newSalt())).to.be.revertedWithCustomError(voting, "HashMismatch");
    await expect(voting.connect(v1).revealVote(1n, salt)).to.be.revertedWithCustomError(voting, "HashMismatch");
    await expect(voting.connect(v1).revealVote(9n, salt)).to.be.revertedWithCustomError(voting, "InvalidCandidate");
    await voting.connect(v1).revealVote(0n, salt);
  });

  it("11. a copied commitment cannot be revealed by another voter", async function () {
    const { voting, v1, v2 } = await loadFixture(commitPhaseFixture);
    const salt = newSalt();
    const c = commitment(0n, salt, v1.address);
    await voting.connect(v1).commitVote(c);
    await voting.connect(v2).commitVote(c); // v2 copies v1's hash
    await voting.startReveal();
    await expect(voting.connect(v2).revealVote(0n, salt)).to.be.revertedWithCustomError(voting, "HashMismatch");
    await voting.connect(v1).revealVote(0n, salt);
  });

  it("12. a voter who never committed cannot reveal", async function () {
    const { voting, v1, v2 } = await loadFixture(commitPhaseFixture);
    const salt = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, salt, v1.address));
    await voting.startReveal();
    await expect(voting.connect(v2).revealVote(0n, newSalt())).to.be.revertedWithCustomError(voting, "NoCommitment");
    await voting.connect(v1).revealVote(0n, salt);
    await voting.endElection();
    const [, counts] = await voting.getResults();
    expect(counts.map(Number)).to.deep.equal([1, 0]);
  });

  it("13. a tied election reports all tied candidates", async function () {
    const { voting, v1, v2 } = await loadFixture(commitPhaseFixture);
    const s1 = newSalt();
    const s2 = newSalt();
    await voting.connect(v1).commitVote(commitment(0n, s1, v1.address));
    await voting.connect(v2).commitVote(commitment(1n, s2, v2.address));
    await voting.startReveal();
    await voting.connect(v1).revealVote(0n, s1);
    await voting.connect(v2).revealVote(1n, s2);
    await voting.endElection();
    expect((await voting.winners()).map(Number)).to.deep.equal([0, 1]);
  });
});
