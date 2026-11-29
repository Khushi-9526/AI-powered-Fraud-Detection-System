package com.bank.fraud.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ConfigUpdateRequest {

    @Min(value = 1, message = "Low risk threshold must be between 1 and 98")
    @Max(value = 98, message = "Low risk threshold must be between 1 and 98")
    private int riskThresholdLow;

    @Min(value = 2, message = "High risk threshold must be between 2 and 99")
    @Max(value = 99, message = "High risk threshold must be between 2 and 99")
    private int riskThresholdHigh;

    @NotNull(message = "Maximum single transaction amount is required")
    @DecimalMin(value = "1.00", message = "Maximum single transaction amount must be at least 1.00")
    private BigDecimal maxSingleTransactionAmount;

    @Min(value = 1, message = "Velocity limit per 5 min must be at least 1")
    @Max(value = 1000, message = "Velocity limit per 5 min cannot exceed 1000")
    private int velocityLimitPer5Min;

    @Min(value = 2, message = "Auto-block score must be between 2 and 100")
    @Max(value = 100, message = "Auto-block score must be between 2 and 100")
    private int autoBlockAboveScore;

    @NotNull(message = "2FA trigger amount is required")
    @DecimalMin(value = "1.00", message = "2FA trigger amount must be at least 1.00")
    private BigDecimal require2FAAboveAmount;

    private String aiModelType;
}
