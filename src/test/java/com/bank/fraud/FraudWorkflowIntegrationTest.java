package com.bank.fraud;

import com.bank.fraud.repository.CaseNoteRepository;
import com.bank.fraud.repository.FraudAlertRepository;
import com.bank.fraud.repository.TransactionRepository;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * End-to-End Integration Tests covering onboarding, fraud detection, alert lifecycle,
 * SOC team collaboration notes, Explainable AI (XAI), formula-safe CSV audit export,
 * and structured GlobalExceptionHandler validation responses.
 */
@SpringBootTest
@AutoConfigureMockMvc
public class FraudWorkflowIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserAccountRepository userAccountRepository;

    @Autowired
    private TransactionRepository transactionRepository;

    @Autowired
    private FraudAlertRepository fraudAlertRepository;

    @Autowired
    private CaseNoteRepository caseNoteRepository;

    @Autowired
    private TotpService totpService;

    @BeforeEach
    void resetDatabase() {
        caseNoteRepository.deleteAll();
        fraudAlertRepository.deleteAll();
        transactionRepository.deleteAll();
        userAccountRepository.deleteAll();
    }

    @Test
    @DisplayName("Full E2E lifecycle: Admin bootstrap -> User registration -> Fraud analysis -> XAI -> Team Case Notes -> CSV Export")
    void fullEndToEndFraudWorkflow() throws Exception {
        // 1. One-time Admin Bootstrap succeeds first time and locks afterward (409)
        MvcResult adminEnrollRes = mockMvc.perform(post("/api/v1/auth/bootstrap-admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"chief.risk\",\"fullName\":\"Sarah Vance\",\"password\":\"AdminStrongPass!2026\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode adminEnroll = objectMapper.readTree(adminEnrollRes.getResponse().getContentAsString());
        String adminTotpSecret = adminEnroll.get("totpSecret").asText();
        assertEquals("ADMIN", adminEnroll.get("role").asText());

        mockMvc.perform(post("/api/v1/auth/bootstrap-admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"second.admin\",\"fullName\":\"Other Admin\",\"password\":\"AnotherPass!2026\"}"))
                .andExpect(status().isConflict());

        // 2. Cardholder self-registration always assigns USER role
        MvcResult userEnrollRes = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"alex.card\",\"fullName\":\"Alexander Wright\",\"accountNumber\":\"4829-9021-3310\",\"password\":\"CardPass!2026\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode userEnroll = objectMapper.readTree(userEnrollRes.getResponse().getContentAsString());
        String userId = userEnroll.get("userId").asText();
        String userTotpSecret = userEnroll.get("totpSecret").asText();
        assertEquals("USER", userEnroll.get("role").asText());

        // 3. Authenticate both Admin and User with their personal TOTP secrets
        String adminToken = authenticate("chief.risk", "AdminStrongPass!2026", adminTotpSecret, "ADMIN");
        String userToken = authenticate("alex.card", "CardPass!2026", userTotpSecret, "USER");

        // 4. User submits a high-risk transaction (with leading '=' in merchant to test CSV neutralization too)
        String txJson = String.format(
                "{\"userId\":\"%s\",\"userName\":\"Alexander Wright\",\"accountNumber\":\"4829-9021-3310\"," +
                "\"amount\":13500.00,\"currency\":\"USD\",\"category\":\"Crypto Exchange\"," +
                "\"merchant\":\"=SUM(A1:A2) Offshore Desk\",\"city\":\"Tehran\",\"country\":\"Iran\"," +
                "\"deviceBrowser\":\"Tor Browser\",\"deviceOs\":\"Linux\",\"deviceTrusted\":false,\"velocityCount\":5}",
                userId
        );
        MvcResult txResult = mockMvc.perform(post("/api/v1/transactions/analyze")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(txJson))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode txNode = objectMapper.readTree(txResult.getResponse().getContentAsString());
        String transactionId = txNode.get("transactionId").asText();
        assertEquals("BLOCKED", txNode.get("status").asText());
        assertTrue(txNode.get("fraud").asBoolean());

        // 5. Explainable AI (XAI) endpoint returns attribution breakdown for Admin
        mockMvc.perform(get("/api/v1/admin/transactions/" + transactionId + "/explain")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transactionId").value(transactionId))
                .andExpect(jsonPath("$.primaryRiskDriver").isNotEmpty())
                .andExpect(jsonPath("$.counterfactualGuidance").isNotEmpty());

        // 6. Retrieve generated alert and collaborate on it (assign analyst + add handoff note)
        MvcResult alertsResult = mockMvc.perform(get("/api/v1/admin/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode alertsArr = objectMapper.readTree(alertsResult.getResponse().getContentAsString());
        assertTrue(alertsArr.size() >= 1);
        String alertId = alertsArr.get(0).get("id").asText();

        mockMvc.perform(patch("/api/v1/admin/cases/" + alertId + "/assign")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"assignedAnalyst\":\"David Chen\",\"workflowStatus\":\"ESCALATED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.assignedAnalyst").value("David Chen"))
                .andExpect(jsonPath("$.workflowStatus").value("ESCALATED"));

        mockMvc.perform(post("/api/v1/admin/cases/" + alertId + "/notes")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Confirmed Tor exit node and OFAC sanction hit; card frozen.\",\"tag\":\"ESCALATION\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.authorName").value("Sarah Vance"))
                .andExpect(jsonPath("$.tag").value("ESCALATION"));

        mockMvc.perform(get("/api/v1/admin/cases/" + alertId + "/notes")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2)); // 1 auto-handoff note + 1 analyst note

        // 7. Server-side CSV Audit Export neutralizes leading '=' spreadsheet formulas
        MvcResult csvResult = mockMvc.perform(get("/api/v1/admin/reports/export.csv")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"fraud-audit-report.csv\""))
                .andReturn();
        String csvBody = csvResult.getResponse().getContentAsString();
        assertTrue(csvBody.contains("\"'=SUM(A1:A2) Offshore Desk\""), "Leading '=' formula must be neutralized");

        // 8. GlobalExceptionHandler returns structured fieldErrors on invalid payloads
        mockMvc.perform(post("/api/v1/admin/cases/" + alertId + "/notes")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.content").exists());
    }

    private String authenticate(String username, String password, String totpSecret, String portal) throws Exception {
        String code = totpService.generateCurrentTotp(totpSecret);
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(String.format(
                                "{\"identifier\":\"%s\",\"password\":\"%s\",\"totpCode\":\"%s\",\"role\":\"%s\"}",
                                username, password, code, portal)))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("token").asText();
    }
}
