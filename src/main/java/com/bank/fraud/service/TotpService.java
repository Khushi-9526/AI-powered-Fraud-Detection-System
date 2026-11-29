package com.bank.fraud.service;

import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Locale;

/**
 * Enterprise implementation of RFC 6238 (TOTP: Time-Based One-Time Password Algorithm)
 * using per-user Base32-encoded secrets and constant-time comparison.
 */
@Service
public class TotpService {

    private static final String HMAC_ALGORITHM = "HmacSHA1";
    private static final int TIME_STEP_SECONDS = 30;
    private static final int DIGITS = 6;
    private static final int MODULO = 1_000_000;
    private static final int SECRET_BYTE_LENGTH = 20; // 160-bit RFC 4226 / RFC 6238 secret
    private static final char[] BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".toCharArray();

    private final SecureRandom secureRandom = new SecureRandom();

    /**
     * Generates a cryptographically secure, unique per-user 160-bit Base32 TOTP secret.
     */
    public String generateUserSecret() {
        byte[] raw = new byte[SECRET_BYTE_LENGTH];
        secureRandom.nextBytes(raw);
        return encodeBase32(raw);
    }

    /**
     * Builds a standard otpauth:// URI for enrolling a user's personal secret in Google Authenticator.
     */
    public String buildOtpAuthUri(String issuer, String accountLabel, String base32Secret) {
        if (base32Secret == null || base32Secret.isBlank()) {
            throw new IllegalArgumentException("User-specific TOTP secret is required.");
        }
        String encodedIssuer = URLEncoder.encode(issuer, StandardCharsets.UTF_8);
        String encodedLabel = URLEncoder.encode(issuer + ":" + accountLabel, StandardCharsets.UTF_8);
        return String.format(
                "otpauth://totp/%s?secret=%s&issuer=%s&algorithm=SHA1&digits=%d&period=%d",
                encodedLabel,
                base32Secret.trim(),
                encodedIssuer,
                DIGITS,
                TIME_STEP_SECONDS
        );
    }

    /**
     * Verifies a user-entered 6-digit TOTP code strictly against the user's own Base32 secret.
     * Allows +/- 1 step clock-skew tolerance using constant-time byte comparison.
     */
    public boolean verifyTotpCode(String code, String userBase32Secret) {
        if (userBase32Secret == null || userBase32Secret.isBlank()) {
            return false;
        }
        if (code == null) {
            return false;
        }

        String trimmed = code.trim();
        if (trimmed.length() != DIGITS || !trimmed.chars().allMatch(Character::isDigit)) {
            return false;
        }

        byte[] keyBytes;
        try {
            keyBytes = decodeBase32(userBase32Secret);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (keyBytes.length == 0) {
            return false;
        }

        long currentEpochSeconds = Instant.now().getEpochSecond();
        long currentStep = currentEpochSeconds / TIME_STEP_SECONDS;
        byte[] providedBytes = trimmed.getBytes(StandardCharsets.UTF_8);

        for (long step = currentStep - 1; step <= currentStep + 1; step++) {
            String expectedCode = generateTotpForStep(step, keyBytes);
            if (MessageDigest.isEqual(expectedCode.getBytes(StandardCharsets.UTF_8), providedBytes)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Generates the current 6-digit TOTP for a specific user's Base32 secret.
     * Intended strictly for internal verification and automated test harnesses.
     */
    public String generateCurrentTotp(String userBase32Secret) {
        if (userBase32Secret == null || userBase32Secret.isBlank()) {
            throw new IllegalArgumentException("A user-specific TOTP secret is required.");
        }
        byte[] keyBytes = decodeBase32(userBase32Secret);
        long currentStep = Instant.now().getEpochSecond() / TIME_STEP_SECONDS;
        return generateTotpForStep(currentStep, keyBytes);
    }

    private String generateTotpForStep(long step, byte[] keyBytes) {
        try {
            byte[] data = ByteBuffer.allocate(8).putLong(step).array();

            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(keyBytes, HMAC_ALGORITHM));
            byte[] hash = mac.doFinal(data);

            int offset = hash[hash.length - 1] & 0x0F;
            int binary = ((hash[offset] & 0x7F) << 24)
                    | ((hash[offset + 1] & 0xFF) << 16)
                    | ((hash[offset + 2] & 0xFF) << 8)
                    | (hash[offset + 3] & 0xFF);

            int otp = binary % MODULO;
            return String.format("%06d", otp);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Failed to calculate HMAC-SHA1 for TOTP", e);
        }
    }

    private String encodeBase32(byte[] data) {
        StringBuilder result = new StringBuilder((data.length * 8 + 4) / 5);
        int buffer = 0;
        int bitsLeft = 0;

        for (byte b : data) {
            buffer = (buffer << 8) | (b & 0xFF);
            bitsLeft += 8;
            while (bitsLeft >= 5) {
                int index = (buffer >> (bitsLeft - 5)) & 0x1F;
                result.append(BASE32_ALPHABET[index]);
                bitsLeft -= 5;
            }
        }
        if (bitsLeft > 0) {
            int index = (buffer << (5 - bitsLeft)) & 0x1F;
            result.append(BASE32_ALPHABET[index]);
        }
        return result.toString();
    }

    private byte[] decodeBase32(String input) {
        String normalized = input.trim().replace("=", "").replace(" ", "").toUpperCase(Locale.ROOT);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int buffer = 0;
        int bitsLeft = 0;

        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            int val;
            if (c >= 'A' && c <= 'Z') {
                val = c - 'A';
            } else if (c >= '2' && c <= '7') {
                val = 26 + (c - '2');
            } else {
                throw new IllegalArgumentException("Invalid Base32 character in TOTP secret.");
            }
            buffer = (buffer << 5) | val;
            bitsLeft += 5;
            if (bitsLeft >= 8) {
                out.write((buffer >> (bitsLeft - 8)) & 0xFF);
                bitsLeft -= 8;
            }
        }
        return out.toByteArray();
    }
}
