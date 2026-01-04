import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { 
  Shield, 
  Key, 
  Smartphone, 
  Monitor, 
  Clock,
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Lock,
  Eye,
  EyeOff
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { format } from "date-fns";

interface ActiveSession {
  id: string;
  device: string;
  location: string;
  lastActive: Date;
  isCurrent: boolean;
}

export function SecuritySettingsView() {
  const { user } = useAuth();
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [showSetup2FA, setShowSetup2FA] = useState(false);
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState(30);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  
  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Mock active sessions
  const [activeSessions] = useState<ActiveSession[]>([
    {
      id: '1',
      device: 'Chrome on Windows',
      location: 'New York, NY',
      lastActive: new Date(),
      isCurrent: true,
    },
    {
      id: '2',
      device: 'Safari on iPhone',
      location: 'New York, NY',
      lastActive: new Date(Date.now() - 2 * 60 * 60 * 1000),
      isCurrent: false,
    },
  ]);

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error('Please fill in all password fields');
      return;
    }
    
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }
    
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    // In a real implementation, this would update the password
    toast.success('Password updated successfully');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const enable2FA = () => {
    setShowSetup2FA(true);
  };

  const complete2FASetup = () => {
    setTwoFactorEnabled(true);
    setShowSetup2FA(false);
    toast.success('Two-factor authentication enabled');
  };

  const disable2FA = () => {
    setTwoFactorEnabled(false);
    toast.success('Two-factor authentication disabled');
  };

  const revokeSession = (sessionId: string) => {
    toast.success('Session revoked');
  };

  const revokeAllSessions = () => {
    toast.success('All other sessions revoked');
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Shield className="w-6 h-6 text-primary" />
          Security Settings
        </h1>
        <p className="text-muted-foreground mt-1">
          Manage your account security and access controls
        </p>
      </div>

      {/* Security Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="w-5 h-5" />
            Security Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-4">
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              {twoFactorEnabled ? (
                <CheckCircle2 className="w-8 h-8 text-green-500" />
              ) : (
                <AlertTriangle className="w-8 h-8 text-yellow-500" />
              )}
              <div>
                <p className="font-medium">Two-Factor Auth</p>
                <Badge variant={twoFactorEnabled ? 'default' : 'secondary'}>
                  {twoFactorEnabled ? 'Enabled' : 'Disabled'}
                </Badge>
              </div>
            </div>
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <CheckCircle2 className="w-8 h-8 text-green-500" />
              <div>
                <p className="font-medium">Password</p>
                <Badge variant="default">Strong</Badge>
              </div>
            </div>
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <Monitor className="w-8 h-8 text-blue-500" />
              <div>
                <p className="font-medium">Active Sessions</p>
                <Badge variant="secondary">{activeSessions.length}</Badge>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-6">
        {/* Change Password */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="w-5 h-5" />
              Change Password
            </CardTitle>
            <CardDescription>
              Update your password regularly for better security
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Current Password</Label>
              <div className="relative">
                <Input 
                  type={showCurrentPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                >
                  {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>New Password</Label>
              <div className="relative">
                <Input 
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Confirm New Password</Label>
              <Input 
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button onClick={handleChangePassword} className="w-full">
              Update Password
            </Button>
          </CardContent>
        </Card>

        {/* Two-Factor Authentication */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="w-5 h-5" />
              Two-Factor Authentication
            </CardTitle>
            <CardDescription>
              Add an extra layer of security to your account
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!showSetup2FA ? (
              <>
                <div className="flex items-center justify-between p-4 bg-accent/50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Lock className={twoFactorEnabled ? 'text-green-500' : 'text-muted-foreground'} />
                    <div>
                      <p className="font-medium">2FA Status</p>
                      <p className="text-sm text-muted-foreground">
                        {twoFactorEnabled ? 'Your account is protected' : 'Not enabled'}
                      </p>
                    </div>
                  </div>
                  <Switch 
                    checked={twoFactorEnabled}
                    onCheckedChange={checked => {
                      if (checked) {
                        enable2FA();
                      } else {
                        disable2FA();
                      }
                    }}
                  />
                </div>
                
                {!twoFactorEnabled && (
                  <div className="p-4 border border-yellow-500/50 bg-yellow-500/10 rounded-lg">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-yellow-500 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium text-yellow-600 dark:text-yellow-400">
                          Recommended for HIPAA Compliance
                        </p>
                        <p className="text-sm text-muted-foreground mt-1">
                          Two-factor authentication helps protect patient data and is recommended for HIPAA compliance.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-4">
                <div className="p-4 bg-muted rounded-lg text-center">
                  <div className="w-32 h-32 bg-background mx-auto mb-4 rounded-lg flex items-center justify-center border">
                    <p className="text-xs text-muted-foreground">QR Code Placeholder</p>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Scan this QR code with your authenticator app
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Enter verification code</Label>
                  <Input placeholder="000000" maxLength={6} />
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setShowSetup2FA(false)} className="flex-1">
                    Cancel
                  </Button>
                  <Button onClick={complete2FASetup} className="flex-1">
                    Verify & Enable
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Session Timeout */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            Session Timeout
          </CardTitle>
          <CardDescription>
            Automatically log out after period of inactivity
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4">
            <Label className="flex-shrink-0">Auto-logout after</Label>
            <Input 
              type="number" 
              value={sessionTimeoutMinutes}
              onChange={e => setSessionTimeoutMinutes(parseInt(e.target.value) || 30)}
              className="w-24"
              min={5}
              max={120}
            />
            <span className="text-muted-foreground">minutes of inactivity</span>
            <Button variant="outline" onClick={() => toast.success('Session timeout updated')}>
              Save
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Active Sessions */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Monitor className="w-5 h-5" />
              Active Sessions
            </CardTitle>
            <CardDescription>
              Manage devices where you're signed in
            </CardDescription>
          </div>
          <Button variant="outline" onClick={revokeAllSessions}>
            <LogOut className="w-4 h-4 mr-2" />
            Sign out all other sessions
          </Button>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[200px]">
            <div className="space-y-3">
              {activeSessions.map(session => (
                <div 
                  key={session.id}
                  className="flex items-center justify-between p-4 border border-border rounded-lg"
                >
                  <div className="flex items-center gap-4">
                    <Monitor className="w-8 h-8 text-muted-foreground" />
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium">{session.device}</p>
                        {session.isCurrent && (
                          <Badge variant="default">Current</Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {session.location} • Last active {format(session.lastActive, 'MMM d, h:mm a')}
                      </p>
                    </div>
                  </div>
                  {!session.isCurrent && (
                    <Button 
                      variant="ghost" 
                      size="sm"
                      onClick={() => revokeSession(session.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
