package com.bank.fraud.controller;

import com.bank.fraud.dto.TransactionRequest;
import com.bank.fraud.dto.TransactionResponse;
import com.bank.fraud.model.FraudAlert;
import com.bank.fraud.model.RiskLevel;
import com.bank.fraud.model.SystemConfig;
import com.bank.fraud.model.Transaction;
import com.bank.fraud.model.UserRole;
import com.bank.fraud.repository.FraudAlertRepository;
import com.bank.fraud.repository.SystemConfigRepository;
import com.bank.fraud.repository.TransactionRepository;
import com.bank.fraud.security.AuthenticatedUserPrincipal;
import com.bank.fraud.service.AlertStreamService;
import com.bank.fraud.service.FraudDetectionEngine;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Transaction Controller handling authenticated real-time payments, history retrieval,
 * and customer alert resolutions with strict resource-ownership enforcement.
 */
@RestController
@RequestMapping("/api/v1/transactions")
@PreAuthorize("hasAnyRole('USER', 'ADMIN')")
public class TransactionController {

    private static final Set<String> ALLOWED_ALERT_ACTIONS = Set.of("VERIFIED", "DISPUTED", "BLOCKED");

    private final FraudDetectionEngine fraudEngine;
    private final TransactionRepository transactionRepository;
    private final FraudAlertRepository fraudAlertRepository;
    private final SystemConfigRepository systemConfigRepository;
    private final AlertStreamService alertStreamService;

    public TransactionController(FraudDetectionEngine fraudEngine,
                                 TransactionRepository transactionRepository,
                                 FraudAlertRepository fraudAlertRepository,
                                 SystemConfigRepository systemConfigRepository,
                                 AlertStreamService alertStreamService) {
        this.fraudEngine = fraudEngine;
        this.transactionRepository = transactionRepository;
        this.fraudAlertRepository = fraudAlertRepository;
        this.systemConfigRepository = systemConfigRepository;
        this.alertStreamService = alertStreamService;
    }

    /**
     * Real-time transaction ingestion and ML anomaly scoring endpoint.
     * Binds non-admin submissions strictly to the authenticated caller's identity.
     */
    @PostMapping("/analyze")
    public ResponseEntity<?> analyzeTransaction(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @Valid @RequestBody TransactionRequest request) {

        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        boolean isAdmin = principal.role() == UserRole.ADMIN;
        if (!isAdmin && request.getUserId() != null && !request.getUserId().equals(principal.userId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "Forbidden",
                    "message", "Cannot submit transactions on behalf of another user."
            ));
        }

        String effectiveUserId = isAdmin ? request.getUserId() : principal.userId();
        String effectiveUserName = isAdmin ? request.getUserName() : principal.fullName();
        String effectiveAccountNumber = isAdmin
                ? request.getAccountNumber()
                : (principal.accountNumber() != null ? principal.accountNumber() : request.getAccountNumber());

        SystemConfig config = systemConfigRepository.findTopByOrderByVersionDesc()
                .orElse(getDefaultConfig());

        TransactionResponse response = fraudEngine.evaluateTransaction(request, config);

        Transaction tx = Transaction.builder()
                .id(response.getTransactionId())
                .userId(effectiveUserId)
                .userName(effectiveUserName)
                .accountNumber(effectiveAccountNumber)
                .amount(request.getAmount())
                .currency(request.getCurrency())
                .category(request.getCategory())
                .merchant(request.getMerchant())
                .locationCity(request.getCity())
                .locationCountry(request.getCountry())
                .locationIp(request.getIpAddress())
                .deviceFingerprint(request.getDeviceFingerprint())
                .deviceOs(request.getDeviceOs())
                .deviceBrowser(request.getDeviceBrowser())
                .deviceIsTrusted(request.getDeviceTrusted())
                .velocityCount(request.getVelocityCount())
                .riskScore(response.getRiskScore())
                .status(response.getStatus())
                .isFraud(response.isFraud())
                .anomalyReasons(String.join("; ", response.getAnomalyReasons()))
                .riskBreakdown(response.getRiskBreakdown())
                .createdAt(LocalDateTime.now())
                .build();

        transactionRepository.save(tx);

        if (response.getRiskScore() >= config.getRiskThresholdLow()) {
            RiskLevel severity = response.getRiskScore() >= 85 ? RiskLevel.CRITICAL :
                                 response.getRiskScore() >= 65 ? RiskLevel.HIGH : RiskLevel.MEDIUM;

            FraudAlert alert = FraudAlert.builder()
                    .id("ALT-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase())
                    .transactionId(tx.getId())
                    .userId(effectiveUserId)
                    .userName(effectiveUserName)
                    .severity(severity)
                    .status("ACTIVE")
                    .title("Suspicious Activity: " + request.getCategory() + " ($" + request.getAmount() + ")")
                    .description("Anomaly detected: " + String.join(", ", response.getAnomalyReasons()))
                    .riskScore(response.getRiskScore())
                    .triggers(String.join("; ", response.getAnomalyReasons()))
                    .createdAt(LocalDateTime.now())
                    .build();

            FraudAlert savedAlert = fraudAlertRepository.save(alert);
            alertStreamService.broadcastAlert(savedAlert);
        }

        return ResponseEntity.ok(response);
    }

    /**
     * Retrieves transaction history for the currently authenticated user.
     */
    @GetMapping("/me")
    public ResponseEntity<List<Transaction>> getMyTransactions(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal) {
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        return ResponseEntity.ok(transactionRepository.findByUserIdOrderByCreatedAtDesc(principal.userId()));
    }

    /**
     * Retrieves transaction history for a specific user ID after enforcing ownership or ADMIN role.
     */
    @GetMapping("/user/{userId}")
    public ResponseEntity<?> getUserTransactions(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @PathVariable String userId) {
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        if (principal.role() != UserRole.ADMIN && !principal.userId().equals(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "Forbidden",
                    "message", "You are not authorized to view another user's transaction history."
            ));
        }
        return ResponseEntity.ok(transactionRepository.findByUserIdOrderByCreatedAtDesc(userId));
    }

    /**
     * Retrieves fraud alerts belonging strictly to the currently authenticated user.
     */
    @GetMapping("/alerts/me")
    public ResponseEntity<List<FraudAlert>> getMyAlerts(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal) {
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        return ResponseEntity.ok(fraudAlertRepository.findByUserIdOrderByCreatedAtDesc(principal.userId()));
    }

    /**
     * Customer resolution for an alert (Verify or Dispute & Block) with ownership verification.
     */
    @PostMapping("/alerts/{alertId}/resolve")
    public ResponseEntity<?> resolveAlert(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal,
            @PathVariable String alertId,
            @RequestParam String action,
            @RequestParam(required = false) String note) {

        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        String normalizedAction = action != null ? action.trim().toUpperCase() : "";
        if (!ALLOWED_ALERT_ACTIONS.contains(normalizedAction)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "Bad Request",
                    "message", "Resolution action must be one of: VERIFIED, DISPUTED, BLOCKED."
            ));
        }

        return fraudAlertRepository.findById(alertId).map(alert -> {
            if (principal.role() != UserRole.ADMIN && !principal.userId().equals(alert.getUserId())) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                        "error", "Forbidden",
                        "message", "You are not authorized to resolve another user's alert."
                ));
            }
            alert.setStatus("RESOLVED");
            alert.setUserResolution(normalizedAction);
            alert.setResolvedAt(LocalDateTime.now());
            fraudAlertRepository.save(alert);
            return ResponseEntity.ok((Object) alert);
        }).orElse(ResponseEntity.notFound().build());
    }

    private SystemConfig getDefaultConfig() {
        return SystemConfig.builder()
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
    }
}
