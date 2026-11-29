package com.bank.fraud;

import com.bank.fraud.model.UserAccount;
import com.bank.fraud.model.UserRole;
import com.bank.fraud.repository.UserAccountRepository;
import com.bank.fraud.service.TotpService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Integration tests verifying all authentication, JWT, per-user TOTP,
 * ownership enforcement, and RBAC security controls.
 */
@SpringBootTest
@AutoConfigureMockMvc
public class SecurityControlsTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserAccountRepository userAccountRepository;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private TotpService totpService;

    private UserAccount userA;
    private UserAccount userB;
    private UserAccount adminUser;

    @BeforeEach
    void setUp() {
        userAccountRepository.deleteAll();

        userA = userAccountRepository.save(UserAccount.builder()
                .id("USR-01")
                .username("alice.user")
                .fullName("Alice Cardholder")
                .accountNumber("4829-9021-3310")
                .tier("Premier Checking")
                .passwordHash(passwordEncoder.encode("UserSecretPass!1"))
                .role(UserRole.USER)
                .totpSecret(totpService.generateUserSecret())
                .enabled(true)
                .build());

        userB = userAccountRepository.save(UserAccount.builder()
                .id("USR-02")
                .username("bob.user")
                .fullName("Bob Cardholder")
                .accountNumber("9012-4421-1189")
                .tier("Private Wealth")
                .passwordHash(passwordEncoder.encode("BobSecretPass!2"))
                .role(UserRole.USER)
                .totpSecret(totpService.generateUserSecret())
                .enabled(true)
                .build());

        adminUser = userAccountRepository.save(UserAccount.builder()
                .id("ADM-01")
                .username("sec.admin")
                .fullName("Sarah Vance")
                .accountNumber(null)
                .tier("Security Operations Tier 3")
                .passwordHash(passwordEncoder.encode("AdminStrongPass!99"))
                .role(UserRole.ADMIN)
                .totpSecret(totpService.generateUserSecret())
                .enabled(true)
                .build());
    }

    @Test
    @DisplayName("1. Unauthenticated requests to admin and transaction APIs are rejected with 401")
    void unauthenticatedRequestsRejected() throws Exception {
        mockMvc.perform(get("/api/v1/admin/config"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/admin/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"riskThresholdLow\":30,\"riskThresholdHigh\":70,\"maxSingleTransactionAmount\":5000,\"velocityLimitPer5Min\":4,\"autoBlockAboveScore\":85,\"require2FAAboveAmount\":2000}"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/v1/transactions/user/USR-01"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("2. Login rejects wrong credentials and refuses client-requested ADMIN role escalation")
    void loginVerifiesCredentialsAndServerRole() throws Exception {
        String aliceTotp = totpService.generateCurrentTotp(userA.getTotpSecret());

        // Wrong password must fail
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"identifier\":\"alice.user\",\"password\":\"WrongPassword!\",\"totpCode\":\"" + aliceTotp + "\",\"role\":\"USER\"}"))
                .andExpect(status().isUnauthorized());

        // Standard USER submitting role=ADMIN must be rejected with 403
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"identifier\":\"alice.user\",\"password\":\"UserSecretPass!1\",\"totpCode\":\"" + aliceTotp + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("3. Public sample-TOTP endpoint is removed and per-user TOTP rejects another user's code")
    void perUserTotpAndNoSampleEndpoint() throws Exception {
        // Sample endpoint no longer publicly accessible
        mockMvc.perform(get("/api/v1/auth/totp/sample"))
                .andExpect(status().isUnauthorized());

        // Bob's TOTP code must not authenticate Alice
        String bobTotp = totpService.generateCurrentTotp(userB.getTotpSecret());
        String aliceTotp = totpService.generateCurrentTotp(userA.getTotpSecret());
        if (!bobTotp.equals(aliceTotp)) {
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"identifier\":\"alice.user\",\"password\":\"UserSecretPass!1\",\"totpCode\":\"" + bobTotp + "\"}"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    @DisplayName("4. Login issues a signed HS256 JWT and SecurityFilterChain validates Bearer tokens")
    void signedJwtAuthenticationAndTamperRejection() throws Exception {
        String token = loginAndGetToken("alice.user", "UserSecretPass!1", userA.getTotpSecret(), "USER");
        assertFalse(token.startsWith("jwt_"));
        assertEquals(3, token.split("\\.").length);

        // Valid JWT succeeds
        mockMvc.perform(get("/api/v1/transactions/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk());

        // Tampered JWT fails with 401
        mockMvc.perform(get("/api/v1/transactions/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token + "tampered"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("5. Transaction history enforces strict ownership checks")
    void transactionHistoryOwnershipEnforced() throws Exception {
        String aliceToken = loginAndGetToken("alice.user", "UserSecretPass!1", userA.getTotpSecret(), "USER");

        // Alice can access her own history
        mockMvc.perform(get("/api/v1/transactions/user/USR-01")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken))
                .andExpect(status().isOk());

        // Alice cannot access Bob's history
        mockMvc.perform(get("/api/v1/transactions/user/USR-02")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("6. Risk threshold updates require authenticated ADMIN role")
    void adminRiskThresholdUpdateRequiresAdminRole() throws Exception {
        String payload = "{\"riskThresholdLow\":35,\"riskThresholdHigh\":70,\"maxSingleTransactionAmount\":8000.00,\"velocityLimitPer5Min\":5,\"autoBlockAboveScore\":88,\"require2FAAboveAmount\":2500.00,\"aiModelType\":\"ENSEMBLE_HYBRID\"}";

        // Standard USER is denied with 403
        String aliceToken = loginAndGetToken("alice.user", "UserSecretPass!1", userA.getTotpSecret(), "USER");
        mockMvc.perform(post("/api/v1/admin/config")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isForbidden());

        // Authenticated ADMIN succeeds with 200
        String adminToken = loginAndGetToken("sec.admin", "AdminStrongPass!99", adminUser.getTotpSecret(), "ADMIN");
        mockMvc.perform(post("/api/v1/admin/config")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk());
    }

    private String loginAndGetToken(String identifier, String password, String totpSecret, String portal) throws Exception {
        String totpCode = totpService.generateCurrentTotp(totpSecret);
        MvcResult result = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(String.format(
                                "{\"identifier\":\"%s\",\"password\":\"%s\",\"totpCode\":\"%s\",\"role\":\"%s\"}",
                                identifier, password, totpCode, portal)))
                .andExpect(status().isOk())
                .andReturn();

        JsonNode json = objectMapper.readTree(result.getResponse().getContentAsString());
        assertTrue(json.get("authenticated").asBoolean());
        return json.get("token").asText();
    }
}
