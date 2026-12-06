const hre = require("hardhat");

async function main() {
  const [admin, ...others] = await hre.ethers.getSigners();
  const voting = await hre.ethers.deployContract("Voting");
  await voting.waitForDeployment();

  for (const name of ["Candidate A", "Candidate B", "Candidate C"]) {
    await (await voting.addCandidate(name)).wait();
  }
  for (const v of others.slice(0, 5)) {
    await (await voting.registerVoter(v.address)).wait();
  }

  console.log("Voting contract deployed to:", await voting.getAddress());
  console.log("Administrator:", admin.address);
  console.log("Candidates added: 3, voters registered: 5");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
