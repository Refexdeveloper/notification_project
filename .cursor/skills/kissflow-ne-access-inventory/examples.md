# Inventory table templates

## A. Activated user inventory

| User | Email | Application | Application role | Status |
|---|---|---|---|---|
| User 1 | — | — | — | Active |
| User 2 | — | — | — | Active |

Rules:

- One row per **verified** application membership + application role
- Do not invent app access from account `UserType` alone
- Status is Kissflow user status (Active / InActive / Invited / …)

## B. Existing group inventory

| Application | Existing group | Current members | Status |
|---|---|---|---|
| Application A | — | — | To verify |
| Application B | — | — | To verify |

## C. Recommended application-role groups

| Application | Role | Recommended group | Users to map |
|---|---|---|---|
| Project Management | Admin | PM_Admin | Based on actual assignments |
| Project Management | Employee | PM_Employee | Based on actual assignments |
| Finance | Admin | Finance_Admin | Based on actual assignments |
| Finance | Approver | Finance_Approver | Based on actual assignments |

## Diff outputs to include

- Users missing from their expected groups
- Recommended new groups (no existing match)
- Unresolved users / roles / access discrepancies
- Proposed schema (after human approval only)

## Stage gate

Stop after recommendations. Do not create groups or change membership until the user approves the mapping.
