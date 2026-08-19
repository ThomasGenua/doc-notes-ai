import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Building2, Plus, Users, UserPlus, Crown, Shield, User, Trash2, Settings } from 'lucide-react';
import { DEFAULT_JURISDICTION, JURISDICTIONS, type JurisdictionCode } from '@/lib/jurisdiction';
import { format } from 'date-fns';
import { TableSkeleton } from "@/components/TableSkeleton";

interface Practice {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  created_at: string;
}

interface PracticeMember {
  id: string;
  user_id: string;
  role: string;
  joined_at: string;
  is_active: boolean;
}

export default function PracticeManagementView() {
  const { user } = useAuth();
  const [practices, setPractices] = useState<Practice[]>([]);
  const [members, setMembers] = useState<PracticeMember[]>([]);
  const [selectedPractice, setSelectedPractice] = useState<Practice | null>(null);
  const [loading, setLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [isAddingMember, setIsAddingMember] = useState(false);
  const [newPracticeName, setNewPracticeName] = useState('');
  const [newPracticeAddress, setNewPracticeAddress] = useState('');
  const [newPracticePhone, setNewPracticePhone] = useState('');
  const [newPracticeEmail, setNewPracticeEmail] = useState('');
  // Defaults to CA, matching DEFAULT_JURISDICTION and the product's stated
  // position. This is the field the whole jurisdiction feature turns on — and
  // until this change there was nowhere in the application to set it.
  const [newPracticeCountry, setNewPracticeCountry] = useState<JurisdictionCode>(DEFAULT_JURISDICTION);
  const [newPracticeSubdivision, setNewPracticeSubdivision] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState('provider');
  const { toast } = useToast();

  useEffect(() => {
    if (user) {
      fetchPractices();
    }
  }, [user]);

  useEffect(() => {
    if (selectedPractice) {
      fetchMembers(selectedPractice.id);
    }
  }, [selectedPractice]);

  const fetchPractices = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('practices')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching practices:', error);
    } else {
      setPractices(data || []);
      if (data && data.length > 0 && !selectedPractice) {
        setSelectedPractice(data[0]);
      }
    }
    setLoading(false);
  };

  const fetchMembers = async (practiceId: string) => {
    const { data, error } = await supabase
      .from('practice_members')
      .select('*')
      .eq('practice_id', practiceId)
      .order('joined_at', { ascending: true });

    if (error) {
      console.error('Error fetching members:', error);
    } else {
      setMembers(data || []);
    }
  };

  const handleCreatePractice = async () => {
    if (!newPracticeName.trim()) {
      toast({
        title: "Missing name",
        description: "Please enter a practice name",
        variant: "destructive",
      });
      return;
    }

    // Create practice
    const { data: practice, error: practiceError } = await supabase
      .from('practices')
      .insert({
        name: newPracticeName,
        address: newPracticeAddress || null,
        phone: newPracticePhone || null,
        email: newPracticeEmail || null,
        country: newPracticeCountry,
        created_by: user!.id,
        subdivision: newPracticeSubdivision || null,
      })
      .select()
      .single();

    if (practiceError) {
      toast({
        title: "Error",
        description: "Failed to create practice",
        variant: "destructive",
      });
      return;
    }

    // Add creator as owner
    const { error: memberError } = await supabase
      .from('practice_members')
      .insert({
        practice_id: practice.id,
        user_id: user!.id,
        role: 'owner',
      });

    if (memberError) {
      // Not a console line. Without this row the practice has no members: it
      // cannot be administered, no jurisdiction can be read from it, and the
      // creator is the only person who can see it at all. Reporting "created
      // successfully" over the top of that is how an orphaned practice gets
      // left behind with nobody aware of it.
      toast({
        title: "Practice created without you as its owner",
        description: `${practice.name} exists but your owner record could not be saved: ${memberError.message}. Ask an administrator to add you before using it.`,
        variant: "destructive",
      });
      setIsCreating(false);
      fetchPractices();
      return;
    }

    toast({
      title: "Practice created",
      description: `${practice.name} has been created successfully`,
    });

    setNewPracticeName('');
    setNewPracticeAddress('');
    setNewPracticePhone('');
    setNewPracticeEmail('');
    setNewPracticeCountry(DEFAULT_JURISDICTION);
    setNewPracticeSubdivision('');
    setIsCreating(false);
    fetchPractices();
  };

  const handleAddMember = async () => {
    if (!newMemberEmail.trim() || !selectedPractice) {
      toast({
        title: "Missing information",
        description: "Please enter an email address",
        variant: "destructive",
      });
      return;
    }

    // In a real app, you'd look up the user by email or send an invitation
    // For now, we'll show a message about invitations
    toast({
      title: "Invitation feature",
      description: "In a production app, this would send an email invitation to the user. For now, members need to be added via the database.",
    });

    setNewMemberEmail('');
    setNewMemberRole('provider');
    setIsAddingMember(false);
  };

  const handleRemoveMember = async (memberId: string) => {
    const { error } = await supabase
      .from('practice_members')
      .delete()
      .eq('id', memberId);

    if (error) {
      toast({
        title: "Error",
        description: "Failed to remove member",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Member removed",
        description: "The member has been removed from the practice",
      });
      if (selectedPractice) {
        fetchMembers(selectedPractice.id);
      }
    }
  };

  const getRoleIcon = (role: string) => {
    switch (role) {
      case 'owner':
        return <Crown className="h-4 w-4 text-warning" />;
      case 'admin':
        return <Shield className="h-4 w-4 text-info" />;
      default:
        return <User className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'owner':
        return <Badge className="bg-warning/10 text-warning border-warning/30">Owner</Badge>;
      case 'admin':
        return <Badge className="bg-info/10 text-info border-info/30">Admin</Badge>;
      case 'provider':
        return <Badge variant="secondary">Provider</Badge>;
      case 'staff':
        return <Badge variant="outline">Staff</Badge>;
      default:
        return <Badge variant="outline">{role}</Badge>;
    }
  };

  const currentUserMember = members.find(m => m.user_id === user?.id);
  const isAdmin = currentUserMember?.role === 'owner' || currentUserMember?.role === 'admin';

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Practice Management</h1>
          <p className="text-muted-foreground">Manage your practice and team members</p>
        </div>
        <Dialog open={isCreating} onOpenChange={setIsCreating}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              Create Practice
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create New Practice</DialogTitle>
              <DialogDescription>
                Set up a new practice to collaborate with your team
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="name">Practice Name *</Label>
                <Input
                  id="name"
                  value={newPracticeName}
                  onChange={(e) => setNewPracticeName(e.target.value)}
                  placeholder="e.g., Downtown Family Medicine"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="address">Address</Label>
                <Input
                  id="address"
                  value={newPracticeAddress}
                  onChange={(e) => setNewPracticeAddress(e.target.value)}
                  placeholder="123 Medical Center Dr"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="phone">Phone</Label>
                  <Input
                    id="phone"
                    value={newPracticePhone}
                    onChange={(e) => setNewPracticePhone(e.target.value)}
                    placeholder="(555) 123-4567"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    value={newPracticeEmail}
                    onChange={(e) => setNewPracticeEmail(e.target.value)}
                    placeholder="office@practice.com"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="country">Billing country</Label>
                  <Select
                    value={newPracticeCountry}
                    onValueChange={(v) => setNewPracticeCountry(v as JurisdictionCode)}
                  >
                    <SelectTrigger id="country"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.values(JURISDICTIONS).map((j) => (
                        <SelectItem key={j.code} value={j.code}>{j.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Decides which billing modules exist for this practice, not just what they are
                    called.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="subdivision">
                    {JURISDICTIONS[newPracticeCountry].subdivisionLabel}
                  </Label>
                  <Input
                    id="subdivision"
                    value={newPracticeSubdivision}
                    onChange={(e) => setNewPracticeSubdivision(e.target.value)}
                    placeholder={newPracticeCountry === 'CA' ? 'Ontario' : 'California'}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setIsCreating(false)}>
                  Cancel
                </Button>
                <Button onClick={handleCreatePractice}>
                  Create Practice
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : practices.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Building2 className="h-12 w-12 mx-auto mb-4 text-muted-foreground opacity-50" />
            <h3 className="font-semibold mb-2">No practices yet</h3>
            <p className="text-muted-foreground mb-4">
              Create a practice to start collaborating with your team
            </p>
            <Button onClick={() => setIsCreating(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Create Your First Practice
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Practice List */}
          <div className="lg:col-span-1">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  Your Practices
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {practices.map((practice) => (
                  <div
                    key={practice.id}
                    onClick={() => setSelectedPractice(practice)}
                    className={`p-3 rounded-lg cursor-pointer transition-colors ${
                      selectedPractice?.id === practice.id
                        ? 'bg-primary/10 border border-primary/20'
                        : 'hover:bg-muted'
                    }`}
                  >
                    <div className="font-medium">{practice.name}</div>
                    {practice.address && (
                      <div className="text-sm text-muted-foreground truncate">
                        {practice.address}
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Practice Details */}
          <div className="lg:col-span-2 space-y-6">
            {selectedPractice && (
              <>
                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle>{selectedPractice.name}</CardTitle>
                        <CardDescription>
                          Created {format(new Date(selectedPractice.created_at), 'MMM d, yyyy')}
                        </CardDescription>
                      </div>
                      {isAdmin && (
                        <Button variant="outline" size="sm">
                          <Settings className="h-4 w-4 mr-2" />
                          Settings
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      {selectedPractice.address && (
                        <div>
                          <div className="text-muted-foreground">Address</div>
                          <div>{selectedPractice.address}</div>
                        </div>
                      )}
                      {selectedPractice.phone && (
                        <div>
                          <div className="text-muted-foreground">Phone</div>
                          <div>{selectedPractice.phone}</div>
                        </div>
                      )}
                      {selectedPractice.email && (
                        <div>
                          <div className="text-muted-foreground">Email</div>
                          <div>{selectedPractice.email}</div>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          <Users className="h-5 w-5" />
                          Team Members
                        </CardTitle>
                        <CardDescription>
                          {members.length} member{members.length !== 1 ? 's' : ''} in this practice
                        </CardDescription>
                      </div>
                      {isAdmin && (
                        <Dialog open={isAddingMember} onOpenChange={setIsAddingMember}>
                          <DialogTrigger asChild>
                            <Button size="sm">
                              <UserPlus className="h-4 w-4 mr-2" />
                              Add Member
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader>
                              <DialogTitle>Add Team Member</DialogTitle>
                              <DialogDescription>
                                Invite a new member to join your practice
                              </DialogDescription>
                            </DialogHeader>
                            <div className="space-y-4 mt-4">
                              <div className="space-y-2">
                                <Label htmlFor="memberEmail">Email Address</Label>
                                <Input
                                  id="memberEmail"
                                  type="email"
                                  value={newMemberEmail}
                                  onChange={(e) => setNewMemberEmail(e.target.value)}
                                  placeholder="colleague@example.com"
                                />
                              </div>
                              <div className="space-y-2">
                                <Label htmlFor="memberRole">Role</Label>
                                <Select value={newMemberRole} onValueChange={setNewMemberRole}>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="admin">Admin</SelectItem>
                                    <SelectItem value="provider">Provider</SelectItem>
                                    <SelectItem value="staff">Staff</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="flex justify-end gap-2">
                                <Button variant="outline" onClick={() => setIsAddingMember(false)}>
                                  Cancel
                                </Button>
                                <Button onClick={handleAddMember}>
                                  Send Invitation
                                </Button>
                              </div>
                            </div>
                          </DialogContent>
                        </Dialog>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    {members.length === 0 ? (
                      <div className="text-center py-4 text-muted-foreground">
                        No members yet
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {members.map((member) => (
                          <div
                            key={member.id}
                            className="flex items-center justify-between p-3 border rounded-lg"
                          >
                            <div className="flex items-center gap-3">
                              {getRoleIcon(member.role)}
                              <div>
                                <div className="font-medium">
                                  {member.user_id === user?.id ? 'You' : `User ${member.user_id.slice(0, 8)}...`}
                                </div>
                                <div className="text-sm text-muted-foreground">
                                  Joined {format(new Date(member.joined_at), 'MMM d, yyyy')}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {getRoleBadge(member.role)}
                              {isAdmin && member.user_id !== user?.id && member.role !== 'owner' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleRemoveMember(member.id)}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
