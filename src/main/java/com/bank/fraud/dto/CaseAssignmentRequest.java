package com.bank.fraud.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseAssignmentRequest {

    @NotBlank(message = "Assignee analyst name or username is required")
    @Size(min = 2, max = 128, message = "Assignee must be between 2 and 128 characters")
    private String assignedAnalyst;

    @NotBlank(message = "Workflow status is required")
    @Pattern(
            regexp = "^(OPEN|INVESTIGATING|ESCALATED|RESOLVED)$",
            message = "Workflow status must be one of: OPEN, INVESTIGATING, ESCALATED, RESOLVED"
    )
    private String workflowStatus;
}
