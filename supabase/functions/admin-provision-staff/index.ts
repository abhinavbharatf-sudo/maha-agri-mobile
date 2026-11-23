import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * High-entropy CSPRNG temporary password generator (16 chars, 96+ bits entropy)
 * Contains uppercase, lowercase, digits, and special characters.
 */
function generateCsprngPassword(length = 16): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+";
  const randomBytes = new Uint8Array(length);
  crypto.getRandomValues(randomBytes);
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars[randomBytes[i] % chars.length];
  }
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Edge Function misconfiguration: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY",
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 1. Authenticate caller via Bearer JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: Missing Bearer token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "");
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user: callerUser }, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !callerUser) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: Invalid or expired token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Authorize caller: must be active admin or hr with completed activation
    const { data: callerProfile } = await supabaseAdmin
      .from("profiles")
      .select("role_id, is_active, is_first_login, department, designation")
      .eq("id", callerUser.id)
      .maybeSingle();

    let callerRole = (callerUser.app_metadata?.role || "").toLowerCase();
    if (!callerRole && callerProfile?.role_id) {
      const { data: roleRow } = await supabaseAdmin
        .from("rbac_roles")
        .select("key")
        .eq("id", callerProfile.role_id)
        .maybeSingle();
      if (roleRow?.key) callerRole = roleRow.key.toLowerCase();
    }

    const isCallerActive = callerProfile?.is_active ?? true;
    const isCallerFirstLogin = callerProfile?.is_first_login ?? callerUser.app_metadata?.is_first_login ?? false;

    const callerDept = (callerProfile?.department || "").toLowerCase();
    const callerDesig = (callerProfile?.designation || "").toLowerCase();

    const isCallerAdminOrHr =
      callerRole === "admin" ||
      callerRole === "super_admin" ||
      callerRole === "hr" ||
      callerRole === "hr_manager" ||
      callerDept === "human resources" ||
      callerDesig.includes("hr") ||
      callerDesig.includes("admin");

    if (!isCallerActive || !isCallerAdminOrHr) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Forbidden: Staff provisioning requires active Administrator or HR role",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (isCallerFirstLogin) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Forbidden: Account requires first-login password activation before performing administrative operations",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json();
    const { action } = body;

    // 3. Action: Create or Invite Staff User
    if (action === "create_staff" || action === "create_or_invite_staff") {
      const {
        email,
        full_name,
        designation = "Other Staff",
        department = "General Operations",
        role_key = "staff",
        assigned_district = null,
        assigned_taluka = null,
        assigned_location = null,
        phone = null,
      } = body;

      if (!email || !full_name) {
        return new Response(
          JSON.stringify({ success: false, error: "Missing required fields: email and full_name" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const tempPassword = body.temporary_password || generateCsprngPassword(16);
      const cleanEmail = email.trim().toLowerCase();

      // Resolve role_id from rbac_roles
      let targetRoleId: string | null = null;
      const { data: roleRow } = await supabaseAdmin
        .from("rbac_roles")
        .select("id")
        .eq("key", role_key)
        .maybeSingle();
      if (roleRow?.id) {
        targetRoleId = roleRow.id;
      } else {
        const { data: defaultRoleRow } = await supabaseAdmin
          .from("rbac_roles")
          .select("id")
          .eq("key", "staff")
          .maybeSingle();
        targetRoleId = defaultRoleRow?.id || null;
      }

      // Use official Supabase Admin Auth API
      const { data: newUserData, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: cleanEmail,
        password: tempPassword,
        email_confirm: true,
        user_metadata: {
          full_name,
          role: role_key,
        },
        app_metadata: {
          role: role_key,
          is_first_login: true,
        },
      });

      if (createError) {
        return new Response(
          JSON.stringify({ success: false, error: createError.message }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const newUserId = newUserData.user.id;
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

      // Update profile created by auth.users trigger, or insert if not present
      const profileData = {
        full_name,
        designation,
        department,
        role_id: targetRoleId,
        is_active: true,
        is_first_login: true,
        password_reset_expires_at: expiresAt,
        assigned_district: assigned_district || null,
        assigned_taluka: assigned_taluka || null,
        assigned_location: assigned_location || (assigned_district ? `${assigned_taluka ? `${assigned_taluka}, ` : ''}${assigned_district}` : null),
        phone: phone || null,
        updated_at: new Date().toISOString(),
      };

      const { data: updatedProf, error: updateError } = await supabaseAdmin
        .from("profiles")
        .update(profileData)
        .eq("id", newUserId)
        .select("employee_code")
        .maybeSingle();

      let employeeCode = updatedProf?.employee_code || null;

      if (!updatedProf) {
        // Fallback insert if trigger did not auto-create profile
        const { data: insertedProf, error: insertError } = await supabaseAdmin
          .from("profiles")
          .insert({
            id: newUserId,
            email: cleanEmail,
            created_at: new Date().toISOString(),
            ...profileData,
          })
          .select("employee_code")
          .maybeSingle();

        if (insertError) {
          return new Response(
            JSON.stringify({ success: false, error: `Auth created but profile failed: ${insertError.message}` }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        employeeCode = insertedProf?.employee_code || null;
      } else if (updateError) {
        return new Response(
          JSON.stringify({ success: false, error: `Auth created but profile update failed: ${updateError.message}` }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Audit Log
      await supabaseAdmin.from("audit_log").insert({
        actor_id: callerUser.id,
        action: "STAFF_PROVISIONED_EDGE_FUNCTION",
        entity_type: "auth_user",
        entity_id: newUserId,
        metadata: {
          email: cleanEmail,
          full_name,
          employee_code: employeeCode,
          role: role_key,
          designation,
          department,
          assigned_district,
          assigned_taluka,
          method: "supabase_admin_auth_api",
        },
      });

      return new Response(
        JSON.stringify({
          success: true,
          user_id: newUserId,
          employee_code: employeeCode,
          email: cleanEmail,
          full_name,
          temporary_password: tempPassword,
          activation_method: "temporary_password",
          message: "Staff member provisioned successfully via Supabase Admin Auth API",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Action: Reset Password / Generate Activation Credentials
    if (action === "reset_password" || action === "generate_activation_password") {
      const { user_id } = body;
      if (!user_id) {
        return new Response(
          JSON.stringify({ success: false, error: "Missing required parameter: user_id" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Check target profile & 60s rate limit
      const { data: targetProfile, error: targetError } = await supabaseAdmin
        .from("profiles")
        .select("id, email, full_name, last_password_reset_at")
        .eq("id", user_id)
        .maybeSingle();

      if (targetError || !targetProfile) {
        return new Response(
          JSON.stringify({ success: false, error: "Target staff user profile not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (targetProfile.last_password_reset_at) {
        const lastReset = new Date(targetProfile.last_password_reset_at).getTime();
        const diffSeconds = (Date.now() - lastReset) / 1000;
        if (diffSeconds < 60) {
          const waitTime = Math.ceil(60 - diffSeconds);
          return new Response(
            JSON.stringify({
              success: false,
              error: `Rate limit exceeded: Please wait ${waitTime} seconds before generating another password`,
            }),
            { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const tempPassword = body.temporary_password || generateCsprngPassword(16);
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

      // Use official Supabase Admin Auth API to update password and enforce app_metadata.is_first_login
      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(user_id, {
        password: tempPassword,
        app_metadata: {
          is_first_login: true,
        },
      });

      if (updateError) {
        return new Response(
          JSON.stringify({ success: false, error: updateError.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Update public.profiles
      await supabaseAdmin
        .from("profiles")
        .update({
          is_first_login: true,
          last_password_reset_at: nowIso,
          password_reset_expires_at: expiresAt,
          updated_at: nowIso,
        })
        .eq("id", user_id);

      // Audit Log
      await supabaseAdmin.from("audit_log").insert({
        actor_id: callerUser.id,
        action: "STAFF_PASSWORD_RESET_EDGE_FUNCTION",
        entity_type: "auth_user",
        entity_id: user_id,
        metadata: {
          target_email: targetProfile.email,
          target_name: targetProfile.full_name,
          method: "supabase_admin_auth_api",
        },
      });

      return new Response(
        JSON.stringify({
          success: true,
          user_id,
          email: targetProfile.email,
          full_name: targetProfile.full_name,
          temporary_password: tempPassword,
          activation_method: "temporary_password",
          expires_at: expiresAt,
          message: "New temporary activation password generated via Supabase Admin Auth API",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: false, error: `Unsupported action: ${action}` }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
