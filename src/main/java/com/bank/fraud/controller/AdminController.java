package com.bank.fraud.controller;

import com.bank.fraud.dto.CaseAssignmentRequest;
import com.bank.fraud.dto.CaseNoteRequest;
import com.bank.fraud.dto.ConfigUpdateRequest;
import com.bank.fraud.dto.TransactionExplanation;
import com.bank.fraud.model.CaseNote;
import com.bank.fraud.model.FraudAlert;
import com.bank.fraud.model.SystemConfig;
import com.bank.fraud.model.Transaction;
import com.bank.fraud.repository.CaseNoteRepository;
import com.bank.fraud.repository.FraudAlertRepository;
import com.bank.fraud.repository.SystemConfigRepository;
import com.bank.fraud.repository.TransactionRepository;
import com.bank.fraud.security.AuthenticatedUserPrincipal;
import com.bank.fraud.service.AlertStreamService;
import com.bank.fraud.service.FraudDetectionEngine;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

/**
 * Admin Security Console REST Controller.
 * Strictly restricted to authenticated callers holding ROLE_ADMIN.
 * Provides risk configuration, Explainable AI (XAI) breakdowns, SOC team case collaboration,
 * real-time SSE alert streaming, and formula-safe CSV audit exports.
 */
@RestController
@RequestMapping("/api/v1/admin")
@PreAuthorize("hasRole('ADMIN')")
public class AdminController {

    private static final Set<String> ALLOWED_NOTE_TAGS = Set.of("INVESTIGATION", "ESCALATION", "HANDOFF", "VERDICT");

    private final SystemConfigRepository configRepository;
    private final TransactionRepository transactionRepository;
    private final FraudAlertRepository alertRepository;
    private final CaseNoteRepository caseNoteRepository;
    private final FraudDetectionEngine fraudEngine;
    private final AlertStreamService alertStreamService;

    public AdminController(SystemConfigRepository configRepository,
                           TransactionRepository transactionRepository,
                           FraudAlertRepository alertRepository,
                           CaseNoteRepository caseNoteRepository,
                           FraudDetectionEngine fraudEngine,
                           AlertStreamService alertStreamService) {
        this.configRepository = configRepository;
        this.transactionRepository = transactionRepository;
        this.alertRepository = alertRepository;
        this.caseNoteRepository = caseNoteRepository;
        this.fraudEngine = fraudEngine;
        this.alertStreamService = alertStreamService;
    }

    /**
     * Get active threshold configuration.
     */
    @GetMapping("/config")
    public ResponseEntity<SystemConfig> getActiveConfig() {
        return ResponseEntity.ok(configRepository.findTopByOrderByVersionDesc()
                .orElseGet(this::createDefaultConfig));
    }

    /**
     * Save updated system configuration thresholds.
     * Enforces ADMIN authorization, threshold bounds, and authenticated operator audit attribution.
     */
    @PostMapping("/config")
    public ResponseEntity<?> updateConfig(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @Valid @RequestBody ConfigUpdateRequest req) {

        if (req.getRiskThresholdLow() >= req.getRiskThresholdHigh()
                || req.getRiskThresholdHigh() > req.getAutoBlockAboveScore()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "Bad Request",
                    "message", "Thresholds must satisfy: riskThresholdLow < riskThresholdHigh <= autoBlockAboveScore."
            ));
        }

        int nextVersion = configRepository.findTopByOrderByVersionDesc()
                .map(c -> c.getVersion() + 1)
                .orElse(1);

        String operator = principal != null
                ? principal.fullName() + " (" + principal.username() + ")"
                : "Authenticated Administrator";

        SystemConfig newConfig = SystemConfig.builder()
                .version(nextVersion)
                .riskThresholdLow(req.getRiskThresholdLow())
                .riskThresholdHigh(req.getRiskThresholdHigh())
                .maxSingleTransactionAmount(req.getMaxSingleTransactionAmount())
                .velocityLimitPer5Min(req.getVelocityLimitPer5Min())
                .autoBlockAboveScore(req.getAutoBlockAboveScore())
                .require2FAAboveAmount(req.getRequire2FAAboveAmount())
                .aiModelType(req.getAiModelType() != null && !req.getAiModelType().isBlank()
                        ? req.getAiModelType().trim()
                        : "ENSEMBLE_HYBRID")
                .updatedBy(operator)
                .build();

        return ResponseEntity.ok(configRepository.save(newConfig));
    }

    /**
     * Retrieve all audited transactions for reporting.
     */
    @GetMapping("/transactions")
    public ResponseEntity<List<Transaction>> getAllTransactions() {
        return ResponseEntity.ok(transactionRepository.findAll());
    }

    /**
     * Explainable AI (XAI) endpoint returning per-vector risk attribution and counterfactual guidance.
     */
    @GetMapping("/transactions/{transactionId}/explain")
    public ResponseEntity<TransactionExplanation> explainTransaction(@PathVariable String transactionId) {
        Transaction tx = transactionRepository.findById(transactionId)
                .orElseThrow(() -> new NoSuchElementException("Transaction not found: " + transactionId));
        return ResponseEntity.ok(fraudEngine.explainTransaction(tx));
    }

    /**
     * Retrieve all fraud alerts.
     */
    @GetMapping("/alerts")
    public ResponseEntity<List<FraudAlert>> getAllAlerts() {
        return ResponseEntity.ok(alertRepository.findAll());
    }

    /**
     * Real-time Server-Sent Events (SSE) stream for connected SOC officers.
     */
    @GetMapping(value = "/alerts/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter streamAlerts() {
        return alertStreamService.subscribe();
    }

    /**
     * SOC Team Collaboration: list chronological analyst investigation notes for an alert.
     */
    @GetMapping("/cases/{alertId}/notes")
    public ResponseEntity<List<CaseNote>> getCaseNotes(@PathVariable String alertId) {
        if (!alertRepository.existsById(alertId)) {
            throw new NoSuchElementException("Alert not found: " + alertId);
        }
        return ResponseEntity.ok(caseNoteRepository.findByAlertIdOrderByCreatedAtAsc(alertId));
    }

    /**
     * SOC Team Collaboration: post an investigation or handoff note attributed to the signed-in admin.
     */
    @PostMapping("/cases/{alertId}/notes")
    public ResponseEntity<CaseNote> addCaseNote(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @PathVariable String alertId,
            @Valid @RequestBody CaseNoteRequest request) {

        if (!alertRepository.existsById(alertId)) {
            throw new NoSuchElementException("Alert not found: " + alertId);
        }

        String normalizedTag = (request.getTag() != null && !request.getTag().isBlank())
                ? request.getTag().trim().toUpperCase()
                : "INVESTIGATION";
        if (!ALLOWED_NOTE_TAGS.contains(normalizedTag)) {
            throw new IllegalArgumentException("Tag must be one of: INVESTIGATION, ESCALATION, HANDOFF, VERDICT.");
        }

        CaseNote note = CaseNote.builder()
                .id("NOTE-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                .alertId(alertId)
                .authorUserId(principal != null ? principal.userId() : "SYSTEM")
                .authorName(principal != null ? principal.fullName() : "Security Analyst")
                .content(request.getContent().trim())
                .tag(normalizedTag)
                .createdAt(LocalDateTime.now())
                .build();

        return ResponseEntity.status(HttpStatus.CREATED).body(caseNoteRepository.save(note));
    }

    /**
     * SOC Team Collaboration: assign an alert to a security analyst and update case workflow status.
     */
    @PatchMapping("/cases/{alertId}/assign")
    public ResponseEntity<FraudAlert> assignCase(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @PathVariable String alertId,
            @Valid @RequestBody CaseAssignmentRequest request) {

        FraudAlert alert = alertRepository.findById(alertId)
                .orElseThrow(() -> new NoSuchElementException("Alert not found: " + alertId));

        alert.setAssignedAnalyst(request.getAssignedAnalyst().trim());
        alert.setWorkflowStatus(request.getWorkflowStatus().trim().toUpperCase());
        FraudAlert updated = alertRepository.save(alert);

        // Automatically record a handoff audit note for team traceability
        CaseNote auditNote = CaseNote.builder()
                .id("NOTE-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                .alertId(alertId)
                .authorUserId(principal != null ? principal.userId() : "SYSTEM")
                .authorName(principal != null ? principal.fullName() : "Security Analyst")
                .content(String.format("Assigned case to %s with status %s.", updated.getAssignedAnalyst(), updated.getWorkflowStatus()))
                .tag("HANDOFF")
                .createdAt(LocalDateTime.now())
                .build();
        caseNoteRepository.save(auditNote);

        return ResponseEntity.ok(updated);
    }

    /**
     * Server-side CSV audit export with spreadsheet formula-injection neutralization.
     */
    @GetMapping(value = "/reports/export.csv", produces = "text/csv")
    public ResponseEntity<byte[]> exportAuditCsv() {
        List<Transaction> transactions = transactionRepository.findAll();
        StringBuilder csv = new StringBuilder();
        csv.append("TransactionID,UserID,UserName,Amount,Currency,Category,Merchant,Country,RiskScore,Status,IsFraud,CreatedAt\n");

        for (Transaction tx : transactions) {
            csv.append(csvCell(tx.getId())).append(',')
               .append(csvCell(tx.getUserId())).append(',')
               .append(csvCell(tx.getUserName())).append(',')
               .append(tx.getAmount() != null ? tx.getAmount().toPlainString() : "0.00").append(',')
               .append(csvCell(tx.getCurrency())).append(',')
               .append(csvCell(tx.getCategory())).append(',')
               .append(csvCell(tx.getMerchant())).append(',')
               .append(csvCell(tx.getLocationCountry())).append(',')
               .append(tx.getRiskScore() != null ? tx.getRiskScore() : 0).append(',')
               .append(tx.getStatus() != null ? tx.getStatus().name() : "").append(',')
               .append(Boolean.TRUE.equals(tx.getIsFraud())).append(',')
               .append(tx.getCreatedAt() != null ? tx.getCreatedAt().toString() : "")
               .append('\n');
        }

        byte[] payload = csv.toString().getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"fraud-audit-report.csv\"")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(payload);
    }

    /**
     * Live metrics summary for Admin Dashboard.
     */
    @GetMapping("/metrics")
    public ResponseEntity<Map<String, Object>> getSystemMetrics() {
        long totalTransactions = transactionRepository.count();
        List<Transaction> fraudTxs = transactionRepository.findByIsFraudTrueOrderByCreatedAtDesc();
        long totalAlerts = alertRepository.count();

        Map<String, Object> metrics = new HashMap<>();
        metrics.put("totalTransactions", totalTransactions);
        metrics.put("fraudInterceptedCount", fraudTxs.size());
        metrics.put("activeAlertsCount", totalAlerts);
        metrics.put("activeSseSubscribers", alertStreamService.getActiveSubscriberCount());
        metrics.put("engineVersion", "4.2.0-JAVA-SPRING");
        metrics.put("jvmVersion", System.getProperty("java.version", "21-LTS"));
        metrics.put("activeThreads", Thread.activeCount());
        metrics.put("memoryTotalMb", Runtime.getRuntime().totalMemory() / (1024 * 1024));
        metrics.put("memoryFreeMb", Runtime.getRuntime().freeMemory() / (1024 * 1024));

        return ResponseEntity.ok(metrics);
    }

    /**
     * Escapes CSV fields per RFC 4180 and neutralizes leading spreadsheet formula characters.
     */
    private String csvCell(String raw) {
        if (raw == null) {
            return "";
        }
        String sanitized = raw.replace("\r", " ").replace("\n", " ");
        if (!sanitized.isEmpty()) {
            char first = sanitized.charAt(0);
            if (first == '=' || first == '+' || first == '-' || first == '@' || first == '\t') {
                sanitized = "'" + sanitized;
            }
        }
        return "\"" + sanitized.replace("\"", "\"\"") + "\"";
    }

    private SystemConfig createDefaultConfig() {
        SystemConfig config = SystemConfig.builder()
                .version(1)
                .riskThresholdLow(40)
                .riskThresholdHigh(75)
                .maxSingleTransactionAmount(new BigDecimal("10000.00"))
                .velocityLimitPer5Min(4)
                .autoBlockAboveScore(85)
                .require2FAAboveAmount(new BigDecimal("3000.00"))
                .aiModelType("ENSEMBLE_HYBRID")
                .updatedBy("System Initializer")
                .build();
        return configRepository.save(config);
    }
}
