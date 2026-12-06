# Blockchain-Based Voting System (commit-reveal) - how to run

Requirements: Node.js 18 or 20 (LTS), a browser with the MetaMask extension.

## 1. Install, compile, test   -> screenshot 1
npm install
npx hardhat compile
npx hardhat test

## 2. Start the local blockchain   -> keep this terminal open
npx hardhat node

## 3. Deploy (second terminal)   -> screenshot 2 (shows the contract address)
npm run deploy:local

## 4. Web interface
npm run frontend            (third terminal; opens a server on http://localhost:3000)

In MetaMask: Add network -> RPC http://127.0.0.1:8545, chain ID 31337, symbol ETH.
Import accounts using the private keys printed by `npx hardhat node`:
  Account #0 = administrator (the deployer)
  Accounts #1 to #5 = registered voters

Open http://localhost:3000, paste the contract address, click Connect Wallet.

## 5. Screenshots to take
 3. Commit phase  : as Account #0 click "Start Commit". Switch MetaMask to Account #1,
                    reconnect, choose a candidate, click "Seal Vote (Commit)".
                    Screenshot the page showing the candidate selected / phase = Commit.
 4. Reveal phase  : as Account #0 click "Start Reveal"; as Account #1 click "Open Vote (Reveal)".
                    Screenshot the page showing phase = Reveal.
 5. Final results : as Account #0 click "End Election"; screenshot the Results table + winner.
 6. Admin panel   : as Account #0 screenshot the Administrator panel showing
                    Registered / Sealed / Opened counts.

Tip: after switching MetaMask accounts, click Connect Wallet again.
