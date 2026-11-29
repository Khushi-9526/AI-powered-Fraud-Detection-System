package com.bank.fraud.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * One-time enrollment response returned when an account is registered or bootstrapped,
 * providing the user's unique TOTP secret for Google Authenticator enrollment.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class EnrollmentResponse {
    private String userId;
    private String username;
    private String fullName;
    private String role;
    private String accountNumber;
    private String totpSecret;
    private String otpAuthUri;
    private String message;
}
