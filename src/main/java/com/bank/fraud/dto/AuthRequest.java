package com.bank.fraud.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AuthRequest {

    /**
     * Optional portal hint (USER or ADMIN). Never trusted to grant privileges;
     * authoritative role is always loaded from the stored UserAccount record.
     */
    private String role;

    @NotBlank(message = "Identifier (username or account number) is required")
    private String identifier;

    @NotBlank(message = "Password is required")
    private String password;

    @NotBlank(message = "6-digit Google Authenticator TOTP code is required")
    @Pattern(regexp = "^\\d{6}$", message = "TOTP code must be exactly 6 numeric digits")
    private String totpCode;
}
