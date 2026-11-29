# Contributing & Team Collaboration Guide

Thank you for collaborating on the **AI-Powered Fraud Detection System (Java 21 / Spring Boot 3)**. This guide defines our team workflow, coding standards, testing requirements, and pull request review checklist.

---

## 1. Branching & Git Workflow

We follow a protected-branch workflow:
- **`main`**: Production-ready, always green on CI (`mvn test` + `npm run lint && npm run build`).
- **`feature/<ticket>-<short-description>`**: New features (e.g., `feature/xai-attribution-panel`).
- **`fix/<ticket>-<short-description>`**: Bug or security fixes (e.g., `fix/ownership-check-alerts`).
- **`test/<scope>`**: Unit and integration test expansions.

### Commit Message Convention (Conventional Commits)
Use clear prefixes so release notes and code reviews stay traceable:
- `feat(engine): add counterfactual risk guidance to XAI service`
- `fix(security): enforce caller ownership on alert resolution`
- `test(integration): add end-to-end fraud workflow MockMvc coverage`
- `docs(readme): update secured REST API endpoint matrix`

---

## 2. Local Verification Before Opening a PR

Run both backend and frontend quality gates before requesting a peer review:

```bash
# 1. Run Java 21 JUnit 5 tests & generate JaCoCo coverage report
mvn clean test jacoco:report

# Coverage HTML report output:
# target/site/jacoco/index.html

# 2. Run TypeScript static type-check & production Vite bundle
npm run lint
npm run build
```

---

## 3. Code Quality & Security Standards

- **Backend (Java 21 / Spring Boot 3.2)**:
  - Use constructor injection (never field `@Autowired` in production beans).
  - Validate every incoming request DTO with Jakarta Bean Validation (`@Valid`, `@NotBlank`, `@Min`, `@Max`, `@Pattern`).
  - Let `GlobalExceptionHandler` format all REST errors uniformly without exposing stack traces.
  - Enforce authentication, RBAC (`@PreAuthorize`), and resource ownership checks on every protected route.
  - Never commit plaintext passwords, JWT secrets, or shared TOTP secrets.
- **Frontend (React 19 / TypeScript)**:
  - Keep Bearer JWTs strictly in React memory (never `localStorage` or `sessionStorage`).
  - Pass `tsc --noEmit` with zero warnings or `any`-leaked domain types.

---

## 4. Peer Code Review Protocol

Every Pull Request requires:
1. Passing GitHub Actions CI (`Java Maven Tests + JaCoCo` and `Frontend Lint + Build`).
2. Completed `.github/PULL_REQUEST_TEMPLATE.md` checklist.
3. At least one teammate review confirming test coverage, security boundaries, and clean architecture.
