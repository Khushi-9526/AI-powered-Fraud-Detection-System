package com.bank.fraud.service;

import com.bank.fraud.model.UserAccount;
import com.bank.fraud.model.UserRole;
import com.bank.fraud.repository.UserAccountRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * Initializes the administrator account from server environment variables when configured.
 * If environment credentials are not set, the one-time /api/v1/auth/bootstrap-admin endpoint
 * remains available until an administrator account is claimed.
 */
@Component
public class AccountBootstrapInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AccountBootstrapInitializer.class);

    private final UserAccountRepository userAccountRepository;
    private final PasswordEncoder passwordEncoder;
    private final TotpService totpService;
    private final String bootstrapAdminUsername;
    private final String bootstrapAdminPassword;
    private final String bootstrapAdminTotpSecret;

    public AccountBootstrapInitializer(
            UserAccountRepository userAccountRepository,
            PasswordEncoder passwordEncoder,
            TotpService totpService,
            @Value("${fraud.bootstrap.admin-username:}") String bootstrapAdminUsername,
            @Value("${fraud.bootstrap.admin-password:}") String bootstrapAdminPassword,
            @Value("${fraud.bootstrap.admin-totp-secret:}") String bootstrapAdminTotpSecret) {
        this.userAccountRepository = userAccountRepository;
        this.passwordEncoder = passwordEncoder;
        this.totpService = totpService;
        this.bootstrapAdminUsername = bootstrapAdminUsername;
        this.bootstrapAdminPassword = bootstrapAdminPassword;
        this.bootstrapAdminTotpSecret = bootstrapAdminTotpSecret;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (bootstrapAdminPassword == null || bootstrapAdminPassword.isBlank()) {
            return;
        }
        if (userAccountRepository.existsByRole(UserRole.ADMIN)) {
            return;
        }

        String username = (bootstrapAdminUsername != null && !bootstrapAdminUsername.isBlank())
                ? bootstrapAdminUsername.trim()
                : "admin";
        String totpSecret = (bootstrapAdminTotpSecret != null && !bootstrapAdminTotpSecret.isBlank())
                ? bootstrapAdminTotpSecret.trim()
                : totpService.generateUserSecret();

        UserAccount admin = UserAccount.builder()
                .id("ADM-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                .username(username)
                .fullName("Security Operations Administrator")
                .accountNumber(null)
                .tier("Security Operations Tier 3")
                .passwordHash(passwordEncoder.encode(bootstrapAdminPassword))
                .role(UserRole.ADMIN)
                .totpSecret(totpSecret)
                .enabled(true)
                .build();

        userAccountRepository.save(admin);
        log.info("Initialized administrator account '{}' from server environment configuration.", username);
    }
}
