"use client";

import { z } from "zod";

// Disable Zod's eval probe to avoid CSP violations.
z.config({ jitless: true });

export default function ZodJitless() { return null; }
