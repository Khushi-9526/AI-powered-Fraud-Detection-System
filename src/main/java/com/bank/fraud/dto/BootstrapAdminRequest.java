package com.bank.fraud.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * One-time first-run administrator account bootstrap request.
 * Only permitted when no administrator account exists in the database.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BootstrapAdminRequest {

    @NotBlank(message = "Admin username is required")
    @Size(min = 3, max = 64, message = "Admin username must be between 3 and 64 characters")
    private String username;

    @NotBlank(message = "Full name is required")
    @Size(min = 2, max = 128, message = "Full name must be between 2 and 128 characters")
    private String fullName;

    @NotBlank(message = "Password is required")
    @Size(min = 10, max = 128, message = "Admin password must be at least 10 characters")
    private String password;
}
