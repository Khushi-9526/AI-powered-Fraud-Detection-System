package com.bank.fraud.security;

import com.bank.fraud.model.UserAccount;
import com.bank.fraud.model.UserRole;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * RFC 7519 HS256 JWT signing and verification service.
 * Loads signing key from server environment configuration with an ephemeral 256-bit
 * SecureRandom fallback when no environment secret is configured.
 */
@Service
public class JwtService {

    private static final Logger log = LoggerFactory.getLogger(JwtService.class);
    private static final String HMAC_SHA256 = "HmacSHA256";
    private static final String EXPECTED_ALG = "HS256";
    private static final String EXPECTED_TYP = "JWT";
    private static final int MIN_SECRET_BYTES = 32;

    private final byte[] signingKey;
    private final long expirationMs;
    private final ObjectMapper objectMapper;

    public JwtService(
            @Value("${security.jwt.secret:}") String configuredSecret,
            @Value("${security.jwt.expiration-ms:86400000}") long expirationMs,
            ObjectMapper objectMapper) {
        this.expirationMs = expirationMs > 0 ? expirationMs : 86400000L;
        this.objectMapper = objectMapper;

        if (configuredSecret != null && !configuredSecret.isBlank()) {
            byte[] keyBytes = configuredSecret.getBytes(StandardCharsets.UTF_8);
            if (keyBytes.length < MIN_SECRET_BYTES) {
                throw new IllegalStateException("SECURITY_JWT_SECRET must be at least 32 bytes (256 bits) long.");
            }
            this.signingKey = keyBytes;
        } else {
            byte[] ephemeralKey = new byte[MIN_SECRET_BYTES];
            new SecureRandom().nextBytes(ephemeralKey);
            this.signingKey = ephemeralKey;
            log.warn("SECURITY_JWT_SECRET is not set; generated an ephemeral in-memory 256-bit signing key for this JVM session.");
        }
    }

    /**
     * Generates a signed HS256 JWT bound to the authenticated user's server-side identity and role.
     */
    public String generateToken(UserAccount user) {
        try {
            long nowEpoch = Instant.now().getEpochSecond();
            long expEpoch = nowEpoch + Math.max(60L, expirationMs / 1000L);

            Map<String, Object> header = new LinkedHashMap<>();
            header.put("alg", EXPECTED_ALG);
            header.put("typ", EXPECTED_TYP);

            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("sub", user.getUsername());
            payload.put("uid", user.getId());
            payload.put("role", user.getRole().name());
            payload.put("name", user.getFullName());
            if (user.getAccountNumber() != null) {
                payload.put("acc", user.getAccountNumber());
            }
            payload.put("iat", nowEpoch);
            payload.put("exp", expEpoch);
            payload.put("jti", UUID.randomUUID().toString());

            Base64.Encoder urlEncoder = Base64.getUrlEncoder().withoutPadding();
            String encodedHeader = urlEncoder.encodeToString(objectMapper.writeValueAsBytes(header));
            String encodedPayload = urlEncoder.encodeToString(objectMapper.writeValueAsBytes(payload));
            String signingInput = encodedHeader + "." + encodedPayload;
            String encodedSignature = urlEncoder.encodeToString(sign(signingInput));

            return signingInput + "." + encodedSignature;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to generate JWT token", e);
        }
    }

    /**
     * Validates a JWT's structure, algorithm, HMAC-SHA256 signature, expiration, and claims.
     */
    public Optional<AuthenticatedUserPrincipal> parseAndValidateToken(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }

        String[] parts = token.split("\\.");
        if (parts.length != 3) {
            return Optional.empty();
        }

        try {
            Base64.Decoder urlDecoder = Base64.getUrlDecoder();
            byte[] headerBytes = urlDecoder.decode(parts[0]);
            byte[] payloadBytes = urlDecoder.decode(parts[1]);
            byte[] providedSignature = urlDecoder.decode(parts[2]);

            Map<String, Object> header = objectMapper.readValue(headerBytes, new TypeReference<>() {});
            if (!EXPECTED_ALG.equals(header.get("alg")) || !EXPECTED_TYP.equals(header.get("typ"))) {
                return Optional.empty();
            }

            String signingInput = parts[0] + "." + parts[1];
            byte[] expectedSignature = sign(signingInput);
            if (!MessageDigest.isEqual(expectedSignature, providedSignature)) {
                return Optional.empty();
            }

            Map<String, Object> claims = objectMapper.readValue(payloadBytes, new TypeReference<>() {});
            Object expObj = claims.get("exp");
            if (!(expObj instanceof Number expNum)) {
                return Optional.empty();
            }

            long nowEpoch = Instant.now().getEpochSecond();
            if (expNum.longValue() <= nowEpoch) {
                return Optional.empty();
            }

            String userId = asString(claims.get("uid"));
            String username = asString(claims.get("sub"));
            String fullName = asString(claims.get("name"));
            String accountNumber = asString(claims.get("acc"));
            String roleStr = asString(claims.get("role"));

            if (userId == null || username == null || roleStr == null) {
                return Optional.empty();
            }

            UserRole role = UserRole.valueOf(roleStr);
            return Optional.of(new AuthenticatedUserPrincipal(
                    userId,
                    username,
                    fullName != null ? fullName : username,
                    accountNumber,
                    role
            ));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private byte[] sign(String signingInput) throws GeneralSecurityException {
        Mac mac = Mac.getInstance(HMAC_SHA256);
        mac.init(new SecretKeySpec(signingKey, HMAC_SHA256));
        return mac.doFinal(signingInput.getBytes(StandardCharsets.UTF_8));
    }

    private String asString(Object value) {
        return value instanceof String s && !s.isBlank() ? s : null;
    }
}
