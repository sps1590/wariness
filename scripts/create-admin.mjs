// Creates (or resets) an administrator account for the Command Center.
//   node --env-file=.env.local scripts/create-admin.mjs <email>
// The password is generated here, written ONLY to .credentials/admin-login.txt (git-ignored),
// and is never printed. Change it after the first sign-in.
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Usage: node --env-file=.env.local scripts/create-admin.mjs <email>");
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local");
  process.exit(1);
}

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

// 18 random bytes -> 24 chars; add fixed classes so any password policy is satisfied.
const password = `${randomBytes(18).toString("base64url")}-Aa9`;

let existing = null;
for (let page = 1; page <= 10 && !existing; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  existing = data.users.find((u) => u.email?.toLowerCase() === email) ?? null;
  if (data.users.length < 200) break;
}

let userId;
if (existing) {
  const { data, error } = await sb.auth.admin.updateUserById(existing.id, { password, email_confirm: true, app_metadata: { ...existing.app_metadata, role: "admin" } });
  if (error) throw error;
  userId = data.user.id;
  console.log("Existing user updated: role set to admin, password reset.");
} else {
  const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role: "admin" } });
  if (error) throw error;
  userId = data.user.id;
  console.log("Admin user created.");
}

mkdirSync(".credentials", { recursive: true });
writeFileSync(
  ".credentials/admin-login.txt",
  `BD-Sentinel AI: administrator login\nSign in at: https://wariness.vercel.app/login\nUser ID (email): ${email}\nPassword: ${password}\n\nChange the password after the first sign-in. Do not share this file or commit it.\n`,
  { mode: 0o600 },
);
console.log(`User id: ${userId}`);
console.log("Password written to .credentials/admin-login.txt (not shown here).");
