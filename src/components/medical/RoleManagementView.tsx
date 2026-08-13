import { useState, useEffect } from "react";
import { Shield, Plus, Trash2, Users, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface UserRole {
  id: string;
  user_id: string;
  role: string;
  email?: string;
}

interface RolePermission {
  id: string;
  role: string;
  permission: string;
}

const ALL_ROLES = ["admin", "physician", "nurse", "medical_assistant", "front_desk", "billing"];
const ALL_PERMISSIONS = [
  "view_patients", "edit_patients", "delete_patients",
  "view_notes", "edit_notes", "delete_notes",
  "view_appointments", "edit_appointments",
  "view_labs", "edit_labs",
  "view_prescriptions", "edit_prescriptions",
  "view_vitals", "edit_vitals",
  "view_immunizations", "edit_immunizations",
  "view_documents", "edit_documents",
  "view_tasks", "edit_tasks",
  "view_reports", "view_analytics",
  "view_telehealth", "view_audit_log",
  "manage_billing", "manage_staff", "manage_roles",
  "manage_practice", "manage_templates", "manage_reminders",
  "admin_settings",
];

export function RoleManagementView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [userRoles, setUserRoles] = useState<UserRole[]>([]);
  const [permissions, setPermissions] = useState<RolePermission[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAssignDialog, setShowAssignDialog] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState("nurse");

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    const [rolesRes, permsRes] = await Promise.all([
      supabase.from("user_roles").select("*"),
      supabase.from("role_permissions").select("*"),
    ]);
    setUserRoles((rolesRes.data as UserRole[]) || []);
    setPermissions((permsRes.data as RolePermission[]) || []);
    setLoading(false);
  };

  const togglePermission = async (role: string, permission: string) => {
    const existing = permissions.find(p => p.role === role && p.permission === permission);
    // Both branches reported success unconditionally while updating local state
    // optimistically, so a failed write left the screen showing a permission as
    // granted or revoked while the database disagreed. For an access control
    // that is the worst direction to be wrong in: someone believes they removed
    // access and it is still there.
    if (existing) {
      const { error } = await supabase.from("role_permissions").delete().eq("id", existing.id);
      if (error) {
        toast({ title: "Permission not changed", description: error.message, variant: "destructive" });
        return;
      }
      setPermissions(prev => prev.filter(p => p.id !== existing.id));
    } else {
      const { data, error } = await supabase.from("role_permissions").insert({ role, permission }).select().single();
      if (error || !data) {
        toast({ title: "Permission not changed", description: error?.message, variant: "destructive" });
        return;
      }
      setPermissions(prev => [...prev, data as RolePermission]);
    }
    toast({ title: "Permission updated" });
  };

  const hasPermission = (role: string, permission: string) =>
    permissions.some(p => p.role === role && p.permission === permission);

  const removeRole = async (id: string) => {
    const { error } = await supabase.from("user_roles").delete().eq("id", id);
    if (error) {
      toast({ title: "Role not removed", description: error.message, variant: "destructive" });
      return;
    }
    setUserRoles(prev => prev.filter(r => r.id !== id));
    toast({ title: "Role removed" });
  };

  const roleBadgeColor = (role: string) => {
    const map: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
      admin: "destructive", physician: "default", nurse: "secondary",
      billing: "outline", front_desk: "outline",
    };
    return map[role] || "outline";
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Shield className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-foreground">Role Management</h1>
            <p className="text-sm text-muted-foreground">Manage user roles and permissions</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            {/* Current User Roles */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5" />
                  User Roles ({userRoles.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {userRoles.length === 0 ? (
                  <p className="text-muted-foreground text-center py-4">No roles assigned yet.</p>
                ) : (
                  <div className="space-y-2">
                    {userRoles.map((ur) => (
                      <div key={ur.id} className="flex items-center justify-between p-3 bg-muted rounded-lg">
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-mono text-muted-foreground">{ur.user_id.slice(0, 8)}...</span>
                          <Badge variant={roleBadgeColor(ur.role)}>{ur.role}</Badge>
                        </div>
                        <Button variant="ghost" size="icon" onClick={() => removeRole(ur.id)} className="text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Permissions Matrix */}
            <Card>
              <CardHeader>
                <CardTitle>Permissions Matrix</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Permission</TableHead>
                        {ALL_ROLES.map(role => (
                          <TableHead key={role} className="text-center capitalize">{role.replace("_", " ")}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ALL_PERMISSIONS.map(perm => (
                        <TableRow key={perm}>
                          <TableCell className="font-medium capitalize">{perm.replace(/_/g, " ")}</TableCell>
                          {ALL_ROLES.map(role => (
                            <TableCell key={role} className="text-center">
                              <Checkbox
                                checked={hasPermission(role, perm)}
                                onCheckedChange={() => togglePermission(role, perm)}
                              />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
