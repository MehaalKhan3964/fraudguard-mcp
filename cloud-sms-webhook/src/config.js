// ─── Supabase Configuration ─────────────────────────────────
// Set these in a .env file (see .env.example) — never commit real credentials.
// Find them in: Supabase Dashboard > Settings > API

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Payment expiry time in minutes
export const PAYMENT_EXPIRY_MINUTES = 30;
