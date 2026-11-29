## Summary
<!-- Briefly explain what this PR adds or fixes and why. -->

## Related Issue
Closes #

## Changes Made
- [ ] Backend Java / Spring Boot changes
- [ ] Frontend React / TypeScript changes
- [ ] Database schema / migration updates
- [ ] Unit & integration tests added/updated

## Code Quality, Testing & Security Checklist
- [ ] `mvn test jacoco:report` passes locally with zero failures
- [ ] `npm run lint` and `npm run build` succeed cleanly
- [ ] All new endpoints enforce authentication, RBAC (`@PreAuthorize`), and ownership checks
- [ ] Request DTOs include Jakarta Bean Validation constraints
- [ ] No hardcoded secrets, passwords, or shared TOTP codes introduced

## Verification Notes
<!-- Describe how teammates can test this PR locally. -->
