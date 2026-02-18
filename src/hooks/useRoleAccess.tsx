import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface RoleAccess {
  roles: string[];
  permissions: string[];
  loading: boolean;
  hasRole: (role: string) => boolean;
  hasPermission: (permission: string) => boolean;
  isAdmin: boolean;
  isPhysician: boolean;
}

export function useRoleAccess(): RoleAccess {
  const { user } = useAuth();
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setRoles([]);
      setPermissions([]);
      setLoading(false);
      return;
    }

    const fetchAccess = async () => {
      setLoading(true);
      
      // Fetch user roles
      const { data: userRoles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id);
      
      const userRoleNames = userRoles?.map(r => r.role) || [];
      setRoles(userRoleNames);

      // Fetch permissions for those roles
      if (userRoleNames.length > 0) {
        const { data: rolePerms } = await supabase
          .from("role_permissions")
          .select("permission")
          .in("role", userRoleNames);
        
        const uniquePerms = [...new Set(rolePerms?.map(p => p.permission) || [])];
        setPermissions(uniquePerms);
      } else {
        // Default: treat authenticated users as physicians (backward compatibility)
        setPermissions([
          "view_patients", "edit_patients", "view_notes", "edit_notes",
          "delete_notes", "manage_billing", "view_audit_log",
        ]);
      }
      
      setLoading(false);
    };

    fetchAccess();
  }, [user]);

  return {
    roles,
    permissions,
    loading,
    hasRole: (role: string) => roles.includes(role),
    hasPermission: (permission: string) => permissions.includes(permission),
    isAdmin: roles.includes("admin"),
    isPhysician: roles.includes("physician") || roles.length === 0, // default
  };
}
