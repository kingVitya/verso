// Shared by the browser bundle (Vite) and the Vercel functions (Node / Edge).
// The anon key is public by design: data access is guarded by Row Level Security.
const env = (typeof import.meta !== 'undefined' && import.meta.env) || {}
const nodeEnv = (typeof process !== 'undefined' && process.env) || {}

export const SUPABASE_URL =
  env.VITE_SUPABASE_URL || nodeEnv.VITE_SUPABASE_URL || nodeEnv.SUPABASE_URL || ''

export const SUPABASE_ANON_KEY =
  env.VITE_SUPABASE_ANON_KEY || nodeEnv.VITE_SUPABASE_ANON_KEY || nodeEnv.SUPABASE_ANON_KEY || ''
