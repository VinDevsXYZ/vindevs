# VinDevs protected hiring system

## Product contract

VinDevs hiring is a direct, two-party transaction. The buyer and creator communicate and work directly. The platform protects the contract, funds, evidence, delivery, and release process. Marketplace Staff and Scam Investigations do not act as middlemen; they only enter after a dispute or safety escalation.

## Lifecycle

`Discovery -> Evaluation -> Hiring -> Communication -> Development -> Delivery -> Completion`

Every active hire must show:

- current state and the one required next action
- accepted contract version
- funded, protected, releasable, refunded, and withdrawn amounts
- active milestone, due date, revision balance, and acceptance criteria
- response timers, withdrawal timer, and dispute status
- complete activity and evidence log

## Transaction rules

1. An offer or accepted application creates a draft contract.
2. Both parties must accept the same immutable contract version.
3. A buyer funds milestones individually. Unfunded work is never expected.
4. Funding moves money into a platform-protected balance, not to a person.
5. The creator submits a delivery against explicit acceptance criteria.
6. Approval closes revisions for that delivery and starts a seven-calendar-day withdrawal hold.
7. A dispute opened during the hold pauses release.
8. At the end of the hold, undisputed funds become withdrawable.
9. Every release, refund, cancellation, and staff decision is appended to an immutable transaction log.

## Contract requirements

- parties and linked identities
- project scope and exclusions
- milestone names, amounts, order, and due dates
- deliverable checklist and acceptance criteria per milestone
- included revisions and revision response timer
- communication expectations and inactivity timer
- intellectual-property transfer point
- cancellation and refund rules
- auto-accept behavior, if enabled
- currency, fees, and creator net amount

Funded terms cannot be edited. A change order creates a new version that both parties must accept.

## Cancellation and refunds

| Situation | Default outcome |
| --- | --- |
| Draft contract | Either party can cancel |
| Accepted but no funded milestone | Either party can cancel |
| Unfunded future milestones | Cancel immediately |
| Funded, work not started | Full refund |
| Funded, partial progress | Mutual partial settlement or staff decision |
| Delivered and awaiting review | Buyer may approve, request an in-scope revision, or dispute |
| Approved inside seven-day hold | Dispute can pause release |
| Withdrawable or withdrawn | Only fraud, chargeback, or policy escalation can reopen |

## Dispute process

1. The reporting party selects a milestone, contract rule, evidence, and requested outcome.
2. The system pauses withdrawal and auto-accept for the disputed amount.
3. The other party receives a structured response window.
4. Marketplace Staff reviews the accepted contract, messages, files, versions, revisions, approvals, and transaction events.
5. Scam Investigations joins when the claim includes fraud, impersonation, stolen work, account compromise, coordinated abuse, or repeat scam signals.
6. The decision can release funds, order corrective delivery, issue a partial or full refund, cancel remaining work, or restrict an account.
7. The outcome updates transaction history and eligible trust indicators.

## Anti-scam systems

- linked Discord and Roblox identity checks
- account age, identity-change, ban, scamlog, and linked-account risk signals
- payment-risk and chargeback screening
- warnings and blocking for off-platform payment requests
- malware scanning, file hashes, immutable versions, and safe previews
- duplicate/stolen portfolio and deliverable detection
- rate limits for offers, applications, cancellations, and disputes
- no trust-score benefit from cancelled, refunded, self-dealt, or suspicious contracts
- staff-visible relationship graph for repeated counterparties and coordinated behavior

## Trust indicators

Public indicators must be factual, recent, and explainable:

- identity linked and last verified date
- completed protected projects
- on-time delivery rate
- median response time
- repeat-buyer rate
- value successfully completed
- revision and cancellation rate
- dispute outcomes separated by responsibility
- active scamlog or safety restrictions

Never use a single opaque trust score. Show the underlying signals and enough sample context to prevent false confidence.

## Core states

### Contract

`DRAFT -> OFFERED -> ACCEPTED -> ACTIVE -> COMPLETED`

Terminal or exceptional states: `DECLINED`, `EXPIRED`, `CANCELLED`, `DISPUTED`.

### Milestone

`UNFUNDED -> FUNDED -> IN_DEVELOPMENT -> DELIVERED -> IN_REVIEW -> APPROVED -> PROTECTION_HOLD -> WITHDRAWABLE -> WITHDRAWN`

Exceptional states: `REVISION_REQUESTED`, `CANCEL_PENDING`, `DISPUTED`, `REFUNDED`, `PARTIALLY_REFUNDED`, `CANCELLED`.

### Dispute

`DRAFT -> OPEN -> RESPONSE_DUE -> MARKETPLACE_REVIEW -> SI_REVIEW_OPTIONAL -> DECIDED -> CLOSED`

## Permission boundary

- Buyer: fund, communicate, approve, request in-scope revisions, cancel, dispute, review.
- Creator: accept, communicate, submit progress and delivery, respond to revisions, cancel, dispute, withdraw eligible funds.
- Marketplace Staff: review contract and transaction disputes, decide release/refund/cancellation, enforce marketplace policy.
- Scam Investigations: investigate fraud and abuse claims, attach safety findings, apply safety restrictions.
- System: enforce state transitions, timers, holds, evidence retention, notifications, and audit logging.

Staff cannot edit contract history, silently move money, or delete evidence. Sensitive staff actions require a reason and become visible audit events.

## Success metrics

- protected hire conversion from listing and portfolio views
- accepted offer rate
- funded contract rate
- milestone completion and full-project completion rate
- median time to first response, funding, delivery, and approval
- ghosting and inactivity intervention rate
- cancellation and dispute rate by lifecycle stage
- dispute decision time
- creator net earnings and withdrawal success
- repeat hire rate and buyer confidence survey
