// Shared by the browser bundle (Vite) and the Vercel functions (Node / Edge).
// The anon key is public by design: data access is guarded by Row Level Security.
const env = (typeof import.meta !== 'undefined' && import.meta.env) || {}
const nodeEnv = (typeof process !== 'undefined' && process.env) || {}

export const SUPABASE_URL =
  env.VITE_SUPABASE_URL || nodeEnv.VITE_SUPABASE_URL || 'https://anbreuuaiooicttifajh.supabase.co'

export const SUPABASE_ANON_KEY =
  env.VITE_SUPABASE_ANON_KEY || nodeEnv.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFuYnJldXVhaW9vaWN0dGlmYWpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg3OTQ5NjksImV4cCI6MjEwNDM3MDk2OX0.9D29b7uO25_xGkPHTt73zHTo_9fqd8_rSK8AiaCMZMc'
