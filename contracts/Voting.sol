// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Commit-reveal voting
/// @notice Voters first commit a hash of (candidateId, salt, voter address),
///         then reveal the choice and salt. Results stay hidden until the end.
contract Voting {
    enum Phase { Registration, Commit, Reveal, Ended }

    struct Candidate {
        string name;
        uint256 votes;
    }

    uint256 public constant MAX_CANDIDATES = 50;

    address public immutable admin;
    Phase public phase;

    Candidate[] private candidates;
    mapping(address => bool) public isRegistered;
    mapping(address => bytes32) public commitments;
    mapping(address => bool) public hasRevealed;

    uint256 public registeredCount;
    uint256 public committedCount;
    uint256 public revealedCount;

    error NotAdmin();
    error NotRegistered();
    error WrongPhase();
    error EmptyName();
    error TooManyCandidates();
    error TooFewCandidates();
    error ZeroAddress();
    error AlreadyRegistered();
    error EmptyCommitment();
    error NoCommitment();
    error AlreadyRevealed();
    error InvalidCandidate();
    error HashMismatch();

    event CandidateAdded(uint256 indexed id, string name);
    event VoterRegistered(address indexed voter);
    event PhaseChanged(Phase newPhase);
    event VoteCommitted(address indexed voter);
    event VoteRevealed(address indexed voter, uint256 candidateId);

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyRegistered() {
        if (!isRegistered[msg.sender]) revert NotRegistered();
        _;
    }

    modifier inPhase(Phase p) {
        if (phase != p) revert WrongPhase();
        _;
    }

    constructor() {
        admin = msg.sender;
        phase = Phase.Registration;
    }

    // ---------------------------------------------------------- Registration
    function addCandidate(string calldata name) external onlyAdmin inPhase(Phase.Registration) {
        if (bytes(name).length == 0) revert EmptyName();
        if (candidates.length >= MAX_CANDIDATES) revert TooManyCandidates();
        candidates.push(Candidate(name, 0));
        emit CandidateAdded(candidates.length - 1, name);
    }

    function registerVoter(address voter) external onlyAdmin inPhase(Phase.Registration) {
        if (voter == address(0)) revert ZeroAddress();
        if (isRegistered[voter]) revert AlreadyRegistered();
        isRegistered[voter] = true;
        registeredCount += 1;
        emit VoterRegistered(voter);
    }

    // ---------------------------------------------------------- Phase control
    function startCommit() external onlyAdmin inPhase(Phase.Registration) {
        if (candidates.length < 2) revert TooFewCandidates();
        phase = Phase.Commit;
        emit PhaseChanged(phase);
    }

    function startReveal() external onlyAdmin inPhase(Phase.Commit) {
        phase = Phase.Reveal;
        emit PhaseChanged(phase);
    }

    function endElection() external onlyAdmin inPhase(Phase.Reveal) {
        phase = Phase.Ended;
        emit PhaseChanged(phase);
    }

    // ---------------------------------------------------------- Commit / reveal
    function commitVote(bytes32 commitment) external onlyRegistered inPhase(Phase.Commit) {
        if (commitment == bytes32(0)) revert EmptyCommitment();
        if (commitments[msg.sender] == bytes32(0)) committedCount += 1;
        commitments[msg.sender] = commitment; // may be replaced until the Commit phase closes
        emit VoteCommitted(msg.sender);
    }

    function revealVote(uint256 candidateId, bytes32 salt)
        external
        onlyRegistered
        inPhase(Phase.Reveal)
    {
        bytes32 c = commitments[msg.sender];
        if (c == bytes32(0)) revert NoCommitment();
        if (hasRevealed[msg.sender]) revert AlreadyRevealed();
        if (candidateId >= candidates.length) revert InvalidCandidate();
        if (keccak256(abi.encodePacked(candidateId, salt, msg.sender)) != c)
            revert HashMismatch();

        hasRevealed[msg.sender] = true;
        candidates[candidateId].votes += 1;
        revealedCount += 1;
        emit VoteRevealed(msg.sender, candidateId);
    }

    // ---------------------------------------------------------- Views
    function candidateCount() external view returns (uint256) {
        return candidates.length;
    }

    function candidateName(uint256 id) external view returns (string memory) {
        if (id >= candidates.length) revert InvalidCandidate();
        return candidates[id].name;
    }

    /// @notice Vote counts are returned as zero until the election has ended.
    function getResults() external view returns (string[] memory names, uint256[] memory counts) {
        uint256 n = candidates.length;
        names = new string[](n);
        counts = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            names[i] = candidates[i].name;
            counts[i] = phase == Phase.Ended ? candidates[i].votes : 0;
        }
    }

    /// @notice Ids of the winner, or of all tied candidates, after the election has ended.
    function winners() external view inPhase(Phase.Ended) returns (uint256[] memory ids) {
        uint256 n = candidates.length;
        uint256 best = 0;
        for (uint256 i = 0; i < n; i++) {
            if (candidates[i].votes > best) best = candidates[i].votes;
        }
        uint256 k = 0;
        for (uint256 i = 0; i < n; i++) {
            if (candidates[i].votes == best) k++;
        }
        ids = new uint256[](k);
        uint256 j = 0;
        for (uint256 i = 0; i < n; i++) {
            if (candidates[i].votes == best) ids[j++] = i;
        }
    }
}
