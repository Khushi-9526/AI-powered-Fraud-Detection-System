# AI-Powered Fraud Detection System (Java Enterprise Edition)

## 🫥 Project Introduction
The **AI-Powered Fraud Detection System** is an enterprise financial security and anomaly prevention platform built on **Java 21 and Spring Boot 3.2.x**, paired with a high-performance modern client console. Designed for retail banking, payment processors, and anti-fraud operations centers, the platform intercepts fraudulent card transactions, velocity bursts, and sanction violations in real time using multi-vector statistical and machine learning anomaly scoring.

Secured by isolated access portals and **RFC 6238 Time-based One-Time Password (Google Authenticator TOTP)** two-factor authentication, it delivers sub-15ms threat detection and granular audit accountability.

---

## 📝 Project Overview and Features

### ☕ 1. Java Spring Boot 3 REST Backend Architecture
* **Controller & Exception Layer:** Clean RESTful endpoints (`AuthController`, `TransactionController`, `AdminController`) backed by centralized `@RestControllerAdvice` (`GlobalExceptionHandler`) and Jakarta Bean Validation.
* **Service & Explainable AI Layer:** `FraudDetectionEngine.java` computes multi-vector anomaly scores across 6 dimensions (Amount Z-score deviation, Velocity frequency, Sanctions/Geo drift, Merchant category, Device fingerprint, and Behavioral ensemble) and generates Explainable AI (XAI) feature attribution with counterfactual guidance.
* **Real-Time Alert Streaming:** `AlertStreamService.java` broadcasts newly detected high-risk alerts over Server-Sent Events (SSE) to connected SOC officers.
* **Data Persistence Layer:** Spring Data JPA entities (`UserAccount`, `Transaction`, `FraudAlert`, `CaseNote`, `SystemConfig`) backed by embedded H2 for local development and MySQL 8.x for production.
* **Security & Per-User TOTP (RFC 6238):** Stateless Spring Security 6 with `JwtAuthenticationFilter` (HS256 signed JWTs), BCrypt password hashing, strict RBAC (`@PreAuthorize`), resource-ownership checks, and per-user Base32 TOTP verification with constant-time comparison.

### 🔐 2. Dual-Role Access, Enrollment & 2FA Gateway
* **Isolated Client vs Security Portals:** Server-enforced segregation between `ROLE_USER` Cardholder accounts and `ROLE_ADMIN` Security Operations—never trusting client-submitted roles.
* **First-Run Admin Setup & Least-Privilege Registration:** One-time `/api/v1/auth/bootstrap-admin` claim that locks permanently once initialized, plus self-registration that strictly assigns `ROLE_USER`.
* **Per-User Google Authenticator (TOTP):** Generates a unique 160-bit Base32 secret per account with an `otpauth://` enrollment URI and 30-second rotating verification window.

### 💳 3. User Dashboard (Client Banking Portal)
* **Real-Time Transaction Alerts:** Instant notifications with threat severity scores (Low, Medium, High, Critical).
* **One-Click Resolution:** Immediate cardholder actions to **Verify Transaction** or **Dispute & Freeze Card** (strictly ownership-verified).
* **Transaction Simulator:** Interactive sandbox to test payments against multi-vector ML anomaly scoring with sub-15ms inference.
* **Transaction Ledger:** Authenticated, user-scoped transaction history with risk levels and payment outcomes.

### 🛡️ 4. Admin Dashboard (Security Operations Console)
* **Detection Reports & Analytics:** 24-hour volume vs anomaly timelines, merchant distribution, risk score density histograms, and suspicious case audit logs.
* **Team Cases & Explainable AI (XAI):** Assign fraud cases across SOC analysts, post timestamped investigation handoff notes (`CaseNote`), inspect per-vector XAI attribution & counterfactuals, and export formula-safe CSV audit reports.
* **Configuration Settings:** Validated sliders to adjust autonomous interception thresholds (Auto-Block ceiling, review floor, velocity limits) with authenticated operator attribution.
* **Algorithm Management:** Multi-model benchmarking (Random Forest v4.2, Isolation Forest, XGBoost), live Confusion Matrix (TP, FP, TN, FN), and dynamic model retraining feedback loops.

---

## ⛏️ Tech Stack, APIs, and Other Resources

### Backend (Java Ecosystem)
* **Core Language:** Java 21 LTS
* **Framework:** Spring Boot 3.2.4
* **Security:** Spring Security 6.x (HS256 Bearer JWT Filter, BCrypt, `@PreAuthorize` RBAC, Explicit CORS, Per-User RFC 6238 TOTP)
* **ORM & Persistence:** Spring Data JPA / Hibernate 6.x
* **Database:** Embedded H2 Database (In-Memory for Dev) / MySQL 8.x Connector
* **Validation & Error Handling:** Jakarta Bean Validation & Centralized `GlobalExceptionHandler`
* **Build & Coverage Tool:** Apache Maven 3.9+ (`pom.xml`) with JaCoCo (`0.8.12`)
* **Testing:** JUnit 5, Mockito & Spring MockMvc (`FraudDetectionEngineTest`, `SecurityControlsTest`, `FraudWorkflowIntegrationTest`)

### Frontend & Visuals
* **Client Framework:** React 19 + TypeScript
* **Styling:** Tailwind CSS v4 (Aesthetic Light Theme)
* **Icons:** Lucide React
* **Charts:** Recharts
* **Build Tooling:** Vite & Node.js

### API Endpoints
| HTTP Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/auth/bootstrap-status` | Public | Checks whether the initial administrator account has been initialized |
| `POST` | `/api/v1/auth/bootstrap-admin` | Public (One-Time) | Provisions the initial `ADMIN` account with BCrypt password & personal TOTP secret; locks once claimed |
| `POST` | `/api/v1/auth/register` | Public | Registers a standard `USER` cardholder account with a unique per-user TOTP secret |
| `POST` | `/api/v1/auth/login` | Public | Verifies stored BCrypt password + per-user RFC 6238 TOTP and issues a signed HS256 JWT |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns the verified identity from the Bearer JWT |
| `POST` | `/api/v1/transactions/analyze` | `USER` / `ADMIN` | Real-time payment ingestion and ML anomaly scoring (bound to caller ownership) |
| `GET` | `/api/v1/transactions/me` | `USER` / `ADMIN` | Fetches transaction history for the authenticated user |
| `GET` | `/api/v1/transactions/user/{id}` | Owner or `ADMIN` | Fetches transaction history after enforcing caller ownership or `ROLE_ADMIN` |
| `GET` | `/api/v1/transactions/alerts/me` | `USER` / `ADMIN` | Fetches fraud alerts for the authenticated user |
| `POST` | `/api/v1/transactions/alerts/{id}/resolve` | Owner or `ADMIN` | Resolves an alert after verifying ownership (`VERIFIED`, `DISPUTED`, `BLOCKED`) |
| `GET` | `/api/v1/admin/config` | `ADMIN` only | Retrieves active fraud rule thresholds |
| `POST` | `/api/v1/admin/config` | `ADMIN` only | Validates and saves updated risk thresholds with authenticated operator attribution |
| `GET` | `/api/v1/admin/transactions/{id}/explain` | `ADMIN` only | **Explainable AI (XAI)**: per-vector risk contribution percentages & counterfactual guidance |
| `GET` | `/api/v1/admin/alerts/stream` | `ADMIN` only | **Real-Time SSE Stream**: pushes live fraud alerts to connected SOC analysts |
| `GET` | `/api/v1/admin/cases/{alertId}/notes` | `ADMIN` only | Retrieves chronological SOC team investigation & handoff notes |
| `POST` | `/api/v1/admin/cases/{alertId}/notes` | `ADMIN` only | Adds a validated analyst note attributed to the signed-in admin |
| `PATCH` | `/api/v1/admin/cases/{alertId}/assign` | `ADMIN` only | Assigns a fraud alert to a teammate and updates workflow status (`OPEN` / `INVESTIGATING` / `ESCALATED` / `RESOLVED`) |
| `GET` | `/api/v1/admin/reports/export.csv` | `ADMIN` only | Downloads RFC 4180 audit CSV with spreadsheet formula-injection neutralization |
| `GET` | `/api/v1/admin/metrics` | `ADMIN` only | Retrieves JVM telemetry, active SSE subscribers, and detection counts |

---

## 🧑‍💻 Getting Started: Setup and Running Instructions

### 1. Prerequisites
* **Java Development Kit (JDK):** Version 21 or higher
* **Apache Maven:** Version 3.9 or higher (or use `./mvnw`)
* **Node.js:** Version 20+ and npm (for frontend asset compilation)

### 2. Running as a Full Java Spring Boot Application
```bash
# 1. Clone the repository
git clone <repository-url>
cd <project-folder>

# 2. Build the entire full-stack project with Maven
# (Maven automatically compiles React assets via frontend-maven-plugin)
mvn clean install

# 3. Launch the Spring Boot application
mvn spring-boot:run
```
* **Application URL:** [http://localhost:8080](http://localhost:8080)
* **Actuator Health Endpoint:** [http://localhost:8080/actuator/health](http://localhost:8080/actuator/health)

### 3. Running the Client Development Server Standalone
```bash
# Install frontend dependencies
npm install

# Start Vite dev server on port 3000
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Running Java Unit, Security & Integration Tests with JaCoCo Coverage
```bash
# Run JUnit 5 & Spring MockMvc suites (FraudDetectionEngineTest, SecurityControlsTest, FraudWorkflowIntegrationTest)
mvn clean test jacoco:report

# Open the generated HTML coverage report:
# target/site/jacoco/index.html
```

---

## 🤝 Teamwork, CI/CD & Collaboration
* **Contribution & Review Workflow:** See [`CONTRIBUTING.md`](CONTRIBUTING.md) for branching conventions, Conventional Commits, and peer review checklists.
* **Automated Quality Gate:** GitHub Actions (`.github/workflows/ci.yml`) runs Java 21 `mvn test jacoco:report` and React `npm run lint && npm run build` on every push and pull request.
* **Templates:** Standardized `.github/PULL_REQUEST_TEMPLATE.md` and `.github/ISSUE_TEMPLATE/bug_report.md` keep team reviews and defect tracking consistent.
* **In-App SOC Collaboration:** Administrators can assign cases across analysts and record timestamped investigation handoffs under the **Team Cases & XAI** tab.

---

## 🔥 Conclusion and License
The **AI-Powered Fraud Detection System** demonstrates a production-grade Java 21 and Spring Boot 3 enterprise application combining real-time multi-vector fraud scoring, Explainable AI (XAI), live SSE alert streaming, SOC team case collaboration, and full JUnit 5 / MockMvc test coverage.

Released under the **Apache-2.0 License**.
