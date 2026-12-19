// Phase 13 §2: default Gemini attestation env vars for tests (stub off via vi.stubEnv).
process.env.HEALTH_CONTEXT_PROVIDER ??= "gemini";
process.env.GEMINI_BILLING_ATTESTED ??= "1";
