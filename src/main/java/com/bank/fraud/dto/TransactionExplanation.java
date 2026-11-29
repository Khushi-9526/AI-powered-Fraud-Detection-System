package com.bank.fraud.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/**
 * Explainable AI (XAI) attribution payload breaking down why a transaction received
 * its composite risk score and providing actionable counterfactual guidance.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class TransactionExplanation {
    private String transactionId;
    private int compositeRiskScore;
    private String decisionStatus;
    private String primaryRiskDriver;
    private Map<String, Double> featureContributionPercent;
    private List<String> triggeredRules;
    private String counterfactualGuidance;
    private String modelAlgorithm;
}
