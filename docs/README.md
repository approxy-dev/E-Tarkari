# Project documentation

| Path         | What it is                                                                                                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reference/` | The supplied specification set: roadmap, playbook, project core, technology, review. **Input, not instructions.** Excluded from lint, format and secret scans. Prettier skip-lists this folder because the files are long and partly generated. |
| `decisions/` | Architecture Decision Records. One file per decision, numbered, immutable once accepted.                                                                                                                                                        |
| `runbooks/`  | Operational procedures a person follows by hand.                                                                                                                                                                                                |

## Decisions

| ADR                                      | Decision                                            |
| ---------------------------------------- | --------------------------------------------------- |
| [0001](decisions/0001-monorepo.md)       | pnpm + Turborepo monorepo, one shared package       |
| [0002](decisions/0002-api-esm.md)        | NestJS API runs as ES modules                       |
| [0003](decisions/0003-database-roles.md) | Two database roles: owner migrates, app role serves |
| [0004](decisions/0004-bilingual.md)      | Bilingual text enforced by types and tests          |

## Runbooks

| Runbook                                      | When to use it                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------ |
| [local-database](runbooks/local-database.md) | Setting up or recovering the local PostgreSQL + PostGIS instance, and the role model |

## Adding a decision

Copy the shape of an existing ADR: Context, Decision, Consequences, Alternatives
rejected. Record _why_, and record what was rejected — the rejected options are
what stops the same debate from recurring.
