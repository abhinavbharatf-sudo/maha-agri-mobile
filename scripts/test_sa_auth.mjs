import { createClient } from "@supabase/supabase-js";
import fs from "fs";

const env = fs.readFileSync(".env.local", "utf8");
let u = "", k = "";
for (const l of env.split("\n")) {
  if (l.startsWith("VITE_SUPABASE_URL=")) u = l.split("=")[1].trim().replace(/^["']|["']$/g, "");
  if (l.startsWith("VITE_SUPABASE_ANON_KEY=")) k = l.split("=")[1].trim().replace(/^["']|["']$/g, "");
}
const client = createClient(u, k, { auth: { persistSession: false } });
const res = await client.auth.signInWithPassword({
  email: "super_admin@abhinavbharat.org",
  password: "Abf@12345"
});
console.log("Sign in result user ID:", res.data?.user?.id);
console.log("Session exists:", Boolean(res.data?.session));
console.log("Error:", res.error);
