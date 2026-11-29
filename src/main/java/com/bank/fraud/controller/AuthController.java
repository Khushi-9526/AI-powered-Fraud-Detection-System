package com.bank.fraud.controller;

import com.bank.fraud.dto.AuthRequest;
import com.bank.fraud.dto.AuthResponse;
import com.bank.fraud.dto.BootstrapAdminRequest;
import com.bank.fraud.dto.EnrollmentResponse;
import com.bank.fraud.dto.RegisterRequest;
import com.bank.fraud.model.UserAccount;
import com.bank.fraud.model.UserRole;
import com.bank.fraud.repository.UserAccountRepository;
import com.bank.fraud.security.AuthenticatedUserPrincipal;
import com.bank.fraud.security.JwtService;
import com.bank.fraud.service.TotpService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Authentication REST Controller providing credential verification, per-user RFC 6238 TOTP 2FA,
 * HS256 JWT issuance, least-privilege user registration, and one-time first-run admin bootstrap.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private static final String TOTP_ISSUER = "FraudShieldBank";

    private final UserAccountRepository userAccountRepository;
    private final PasswordEncoder passwordEncoder;
    private final TotpService totpService;
    private final JwtService jwtService;
    private final SecureRandom secureRandom = new SecureRandom();

    public AuthController(
            UserAccountRepository userAccountRepository,
            PasswordEncoder passwordEncoder,
            TotpService totpService,
            JwtService jwtService) {
        this.userAccountRepository = userAccountRepository;
        this.passwordEncoder = passwordEncoder;
        this.totpService = totpService;
        this.jwtService = jwtService;
    }

    /**
     * Reports whether an initial administrator account has been provisioned.
     */
    @GetMapping("/bootstrap-status")
    public ResponseEntity<Map<String, Boolean>> getBootstrapStatus() {
        return ResponseEntity.ok(Map.of(
                "adminInitialized", userAccountRepository.existsByRole(UserRole.ADMIN)
        ));
    }

    /**
     * One-time first-run administrator setup endpoint.
     * Permanently locks once any ADMIN account exists in the database.
     */
    @PostMapping("/bootstrap-admin")
    @Transactional
    public synchronized ResponseEntity<?> bootstrapAdmin(@Valid @RequestBody BootstrapAdminRequest request) {
        if (userAccountRepository.existsByRole(UserRole.ADMIN)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "error", "Conflict",
                    "message", "Administrator account is already initialized."
            ));
        }

        String normalizedUsername = request.getUsername().trim();
        if (userAccountRepository.existsByUsernameIgnoreCase(normalizedUsername)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "error", "Conflict",
                    "message", "Username is already registered."
            ));
        }

        String totpSecret = totpService.generateUserSecret();
        UserAccount admin = UserAccount.builder()
                .id("ADM-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                .username(normalizedUsername)
                .fullName(request.getFullName().trim())
                .accountNumber(null)
                .tier("Security Operations Tier 3")
                .passwordHash(passwordEncoder.encode(request.getPassword()))
                .role(UserRole.ADMIN)
                .totpSecret(totpSecret)
                .enabled(true)
                .build();

        userAccountRepository.save(admin);

        return ResponseEntity.status(HttpStatus.CREATED).body(EnrollmentResponse.builder()
                .userId(admin.getId())
                .username(admin.getUsername())
                .fullName(admin.getFullName())
                .role(admin.getRole().name())
                .totpSecret(totpSecret)
                .otpAuthUri(totpService.buildOtpAuthUri(TOTP_ISSUER, admin.getUsername(), totpSecret))
                .message("Administrator account initialized. Enroll this secret in Google Authenticator before signing in.")
                .build());
    }

    /**
     * Registers a standard cardholder account with least-privilege USER role and a unique per-user TOTP secret.
     */
    @PostMapping("/register")
    @Transactional
    public ResponseEntity<?> registerUser(@Valid @RequestBody RegisterRequest request) {
        String normalizedUsername = request.getUsername().trim();
        if (userAccountRepository.existsByUsernameIgnoreCase(normalizedUsername)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "error", "Conflict",
                    "message", "Username is already registered."
            ));
        }

        String accountNumber = (request.getAccountNumber() != null && !request.getAccountNumber().isBlank())
                ? request.getAccountNumber().trim()
                : generateAccountNumber();

        if (userAccountRepository.existsByAccountNumber(accountNumber)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "error", "Conflict",
                    "message", "Account number is already registered."
            ));
        }

        String totpSecret = totpService.generateUserSecret();
        UserAccount user = UserAccount.builder()
                .id("USR-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                .username(normalizedUsername)
                .fullName(request.getFullName().trim())
                .accountNumber(accountNumber)
                .tier("Premier Checking")
                .passwordHash(passwordEncoder.encode(request.getPassword()))
                .role(UserRole.USER)
                .totpSecret(totpSecret)
                .enabled(true)
                .build();

        userAccountRepository.save(user);

        return ResponseEntity.status(HttpStatus.CREATED).body(EnrollmentResponse.builder()
                .userId(user.getId())
                .username(user.getUsername())
                .fullName(user.getFullName())
                .role(user.getRole().name())
                .accountNumber(user.getAccountNumber())
                .totpSecret(totpSecret)
                .otpAuthUri(totpService.buildOtpAuthUri(TOTP_ISSUER, user.getUsername(), totpSecret))
                .message("Account registered. Enroll this secret in Google Authenticator before signing in.")
                .build());
    }

    /**
     * Authenticates a registered user against stored BCrypt credentials and their user-specific TOTP secret,
     * issuing a cryptographically signed HS256 JWT bound to the user's authoritative server-side role.
     */
    @PostMapping("/login")
    public ResponseEntity<AuthResponse> login(@Valid @RequestBody AuthRequest request) {
        String identifier = request.getIdentifier().trim();
        Optional<UserAccount> accountOpt = userAccountRepository
                .findByUsernameIgnoreCaseOrAccountNumber(identifier, identifier);

        if (accountOpt.isEmpty() || !accountOpt.get().isEnabled()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(AuthResponse.builder()
                    .authenticated(false)
                    .message("Invalid account credentials or authenticator code.")
                    .build());
        }

        UserAccount user = accountOpt.get();
        if (!passwordEncoder.matches(request.getPassword(), user.getPasswordHash())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(AuthResponse.builder()
                    .authenticated(false)
                    .message("Invalid account credentials or authenticator code.")
                    .build());
        }

        boolean isTotpValid = totpService.verifyTotpCode(request.getTotpCode(), user.getTotpSecret());
        if (!isTotpValid) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(AuthResponse.builder()
                    .authenticated(false)
                    .message("Invalid or expired 6-digit Google Authenticator code.")
                    .build());
        }

        // Enforce portal boundary without ever elevating privileges from the request payload
        if ("ADMIN".equalsIgnoreCase(request.getRole()) && user.getRole() != UserRole.ADMIN) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(AuthResponse.builder()
                    .authenticated(false)
                    .message("Administrator clearance is required to access the Admin Security Portal.")
                    .build());
        }

        String signedJwt = jwtService.generateToken(user);

        return ResponseEntity.ok(AuthResponse.builder()
                .authenticated(true)
                .userId(user.getId())
                .token(signedJwt)
                .role(user.getRole().name())
                .name(user.getFullName())
                .accountNumber(user.getAccountNumber())
                .tier(user.getTier())
                .message("Authentication successful via verified credentials and per-user TOTP.")
                .serverTimeEpoch(Instant.now().getEpochSecond())
                .build());
    }

    /**
     * Returns the currently authenticated user's verified session identity.
     */
    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> currentUser(
            @AuthenticationPrincipal AuthenticatedUserPrincipal principal) {
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        return ResponseEntity.ok(Map.of(
                "userId", principal.userId(),
                "username", principal.username(),
                "name", principal.fullName(),
                "accountNumber", principal.accountNumber() != null ? principal.accountNumber() : "",
                "role", principal.role().name()
        ));
    }

    private String generateAccountNumber() {
        int part1 = 1000 + secureRandom.nextInt(9000);
        int part2 = 1000 + secureRandom.nextInt(9000);
        int part3 = 1000 + secureRandom.nextInt(9000);
        return String.format("%04d-%04d-%04d", part1, part2, part3);
    }
}
