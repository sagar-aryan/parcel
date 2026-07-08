import { createClient } from '@supabase/supabase-js'

const url = (import.meta as any).env?.VITE_SUPABASE_URL as string
const key = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY as string

if (!url || !key) {
  // Surfaced clearly in dev if env is missing
  console.error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY')
}

export const supabase = createClient(url, key)
