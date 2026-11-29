package com.bank.fraud.security;

import com.bank.fraud.model.UserRole;

/**
 * Immutable authenticated principal populated into Spring SecurityContext after JWT verification.
 */
public record AuthenticatedUserPrincipal(
        String userId,
        String username,
        String fullName,
        String accountNumber,
        UserRole role
) {
}
