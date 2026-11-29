package com.bank.fraud;

import com.bank.fraud.dto.TransactionRequest;
import com.bank.fraud.dto.TransactionResponse;
import com.bank.fraud.model.SystemConfig;
import com.bank.fraud.model.TransactionStatus;
import com.bank.fraud.service.FraudDetectionEngine;
import com.bank.fraud.service.TotpService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Unit Tests for Java 21 Fraud Detection Engine & TOTP Authenticator.
 */
public class FraudDetectionEngineTest {

    private FraudDetectionEngine engine;
    private TotpService totpService;
    private SystemConfig defaultConfig;

    @BeforeEach
    void setUp() {
        engine = new FraudDetectionEngine();
        totpService = new TotpService();
        defaultConfig = SystemConfig.builder()
                .version(1)
                .riskThresholdLow(40)
                .riskThresholdHigh(75)
                .maxSingleTransactionAmount(new BigDecimal("10000.00"))
                .velocityLimitPer5Min(4)
                .autoBlockAboveScore(85)
                .require2FAAboveAmount(new BigDecimal("3000.00"))
                .aiModelType("ENSEMBLE_HYBRID")
                .build();
    }

    @Test
    @DisplayName("Should approve low-risk everyday transactions")
    void testNormalApprovedTransaction() {
        TransactionRequest request = TransactionRequest.builder()
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(new BigDecimal("45.50"))
                .currency("USD")
                .category("Food & Dining")
                .merchant("Starbucks Coffee")
                .city("New York")
                .country("United States")
                .deviceBrowser("Mobile Safari")
                .deviceOs("iOS 18.1")
                .deviceTrusted(true)
                .velocityCount(1)
                .build();

        TransactionResponse response = engine.evaluateTransaction(request, defaultConfig);

        assertNotNull(response);
        assertEquals(TransactionStatus.APPROVED, response.getStatus());
        assertFalse(response.isFraud());
        assertTrue(response.getRiskScore() < 30);
    }

    @Test
    @DisplayName("Should block transactions exceeding maximum ceiling threshold")
    void testExcessiveAmountAutoBlock() {
        TransactionRequest request = TransactionRequest.builder()
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(new BigDecimal("14500.00"))
                .currency("USD")
                .category("Wire Transfer")
                .merchant("Global Swift Wire")
                .city("New York")
                .country("United States")
                .deviceTrusted(true)
                .velocityCount(1)
                .build();

        TransactionResponse response = engine.evaluateTransaction(request, defaultConfig);

        assertNotNull(response);
        assertEquals(TransactionStatus.BLOCKED, response.getStatus());
        assertTrue(response.isFraud());
        assertTrue(response.getRiskScore() >= 85);
    }

    @Test
    @DisplayName("Should block transactions initiated from sanctioned territories")
    void testSanctionedTerritoryBlock() {
        TransactionRequest request = TransactionRequest.builder()
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(new BigDecimal("250.00"))
                .currency("USD")
                .category("Peer-to-Peer")
                .merchant("Anonymous Escrow")
                .city("Pyongyang")
                .country("North Korea")
                .deviceTrusted(false)
                .velocityCount(1)
                .build();

        TransactionResponse response = engine.evaluateTransaction(request, defaultConfig);

        assertNotNull(response);
        assertEquals(TransactionStatus.BLOCKED, response.getStatus());
        assertTrue(response.isFraud());
        assertTrue(response.getAnomalyReasons().stream().anyMatch(r -> r.contains("sanctions")));
    }

    @Test
    @DisplayName("Should verify valid user-specific Google Authenticator TOTP token and reject bypasses")
    void testTotpVerification() {
        String userASecret = totpService.generateUserSecret();
        String userBSecret = totpService.generateUserSecret();
        assertNotEquals(userASecret, userBSecret);

        String codeForUserA = totpService.generateCurrentTotp(userASecret);
        assertNotNull(codeForUserA);
        assertEquals(6, codeForUserA.length());
        assertTrue(totpService.verifyTotpCode(codeForUserA, userASecret));

        // Must reject null/blank secrets (no shared fallback secret)
        assertFalse(totpService.verifyTotpCode(codeForUserA, null));
        assertFalse(totpService.verifyTotpCode(codeForUserA, ""));

        // Must reject previously hardcoded demo bypass code unless it happens to equal the live code
        if (!"492817".equals(codeForUserA)) {
            assertFalse(totpService.verifyTotpCode("492817", userASecret));
        }

        // Must reject another user's TOTP code when secrets differ
        String codeForUserB = totpService.generateCurrentTotp(userBSecret);
        if (!codeForUserA.equals(codeForUserB)) {
            assertFalse(totpService.verifyTotpCode(codeForUserB, userASecret));
        }
    }

    @Test
    @DisplayName("Should flag high-velocity bursts combined with untrusted Tor browser")
    void testVelocityAndTorProxyDetection() {
        TransactionRequest request = TransactionRequest.builder()
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(new BigDecimal("1800.00"))
                .currency("USD")
                .category("Crypto Exchange")
                .merchant("Offshore Crypto OTC")
                .city("Lagos")
                .country("Nigeria")
                .deviceBrowser("Tor Browser 13.0")
                .deviceOs("Linux VPN")
                .deviceTrusted(false)
                .velocityCount(6)
                .build();

        TransactionResponse response = engine.evaluateTransaction(request, defaultConfig);

        assertEquals(TransactionStatus.BLOCKED, response.getStatus());
        assertTrue(response.isFraud());
        assertTrue(response.getRiskBreakdown().getVelocityRisk() >= 75);
        assertTrue(response.getRiskBreakdown().getDeviceRisk() >= 90);
        assertTrue(response.getAnomalyReasons().stream().anyMatch(r -> r.contains("Velocity spike")));
    }

    @Test
    @DisplayName("Should generate Explainable AI feature attribution and counterfactual guidance")
    void testExplainableAiAttribution() {
        TransactionRequest request = TransactionRequest.builder()
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(new BigDecimal("12500.00"))
                .currency("USD")
                .category("Peer-to-Peer Wire")
                .merchant("Global Wire Desk")
                .city("London")
                .country("United Kingdom")
                .deviceBrowser("Chrome 128")
                .deviceOs("Windows 11")
                .deviceTrusted(false)
                .velocityCount(5)
                .build();

        TransactionResponse evaluated = engine.evaluateTransaction(request, defaultConfig);
        com.bank.fraud.model.Transaction persisted = com.bank.fraud.model.Transaction.builder()
                .id(evaluated.getTransactionId())
                .userId("USR-01")
                .userName("Alexander Wright")
                .accountNumber("4829-9021-3310")
                .amount(request.getAmount())
                .currency("USD")
                .category(request.getCategory())
                .merchant(request.getMerchant())
                .riskScore(evaluated.getRiskScore())
                .status(evaluated.getStatus())
                .isFraud(evaluated.isFraud())
                .anomalyReasons(String.join("; ", evaluated.getAnomalyReasons()))
                .riskBreakdown(evaluated.getRiskBreakdown())
                .build();

        com.bank.fraud.dto.TransactionExplanation explanation = engine.explainTransaction(persisted);

        assertNotNull(explanation);
        assertEquals(evaluated.getTransactionId(), explanation.getTransactionId());
        assertEquals(6, explanation.getFeatureContributionPercent().size());
        double sumPct = explanation.getFeatureContributionPercent().values().stream()
                .mapToDouble(Double::doubleValue).sum();
        assertTrue(sumPct >= 99.0 && sumPct <= 101.0, "Attribution percentages should sum near 100%");
        assertNotNull(explanation.getPrimaryRiskDriver());
        assertTrue(explanation.getCounterfactualGuidance().contains("Primary driver"));
    }
}
