package com.bank.fraud.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseNoteRequest {

    @NotBlank(message = "Note content is required")
    @Size(min = 3, max = 2000, message = "Note content must be between 3 and 2000 characters")
    private String content;

    @Size(max = 32, message = "Tag cannot exceed 32 characters")
    private String tag; // INVESTIGATION, ESCALATION, HANDOFF, VERDICT
}
