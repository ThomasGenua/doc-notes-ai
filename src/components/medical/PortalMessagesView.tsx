import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { MessageSquare, Send, Plus, ArrowLeft, User, Clock, Sparkles, Wand2, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { TableSkeleton } from "@/components/TableSkeleton";

interface Patient {
  id: string;
  first_name: string;
  last_name: string;
  email?: string;
}

interface PortalMessage {
  id: string;
  patient_id: string;
  physician_id: string;
  sender_type: string;
  subject: string;
  content: string;
  is_read: boolean;
  read_at?: string;
  created_at: string;
  category?: string | null;
  urgency?: string | null;
  suggested_reply?: string | null;
  triaged_at?: string | null;
}

const URGENCY_STYLES: Record<string, string> = {
  urgent: "bg-destructive text-destructive-foreground",
  high: "bg-warning text-primary-foreground",
  normal: "bg-info text-primary-foreground",
  low: "bg-muted text-muted-foreground",
};

const CATEGORY_LABELS: Record<string, string> = {
  clinical: "Clinical",
  refill: "Refill",
  billing: "Billing",
  admin: "Admin",
};

export default function PortalMessagesView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [messages, setMessages] = useState<PortalMessage[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<PortalMessage | null>(null);
  const [loading, setLoading] = useState(true);
  const [isComposing, setIsComposing] = useState(false);
  const [newPatientId, setNewPatientId] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newContent, setNewContent] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [sending, setSending] = useState(false);
  const [triaging, setTriaging] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const { toast } = useToast();
  const ui = useUiTranslation();

  const triageInbox = async () => {
    setTriaging(true);
    try {
      const { data, error } = await supabase.functions.invoke('triage-message', { body: {} });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: 'Inbox triaged', description: `${data.processed} message(s) classified.` });
      await fetchMessages();
    } catch (e) {
      toast({ title: 'Triage failed', description: e instanceof Error ? e.message : 'Unknown', variant: 'destructive' });
    } finally {
      setTriaging(false);
    }
  };

  const draftReply = async () => {
    if (!selectedMessage) return;
    setDrafting(true);
    try {
      const { data, error } = await supabase.functions.invoke('draft-message-reply', {
        body: {
          subject: selectedMessage.subject,
          content: selectedMessage.content,
          patientId: selectedMessage.patient_id,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setReplyContent(data.draft);
    } catch (e) {
      toast({ title: 'Draft failed', description: e instanceof Error ? e.message : 'Unknown', variant: 'destructive' });
    } finally {
      setDrafting(false);
    }
  };

  useEffect(() => {
    if (user) {
      fetchMessages();
      fetchPatients();
    }
  }, [user]);

  // Auto-triage any untriaged inbound messages once per session
  const [autoTriaged, setAutoTriaged] = useState(false);
  useEffect(() => {
    if (autoTriaged || triaging || loading) return;
    const untriaged = messages.filter(
      (m) => m.sender_type === 'patient' && !m.triaged_at
    );
    if (untriaged.length > 0) {
      setAutoTriaged(true);
      triageInbox();
    }
  }, [messages, loading, triaging, autoTriaged]);

  const fetchMessages = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('portal_messages')
      .select('*')
      .eq('physician_id', user!.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching messages:', error);
    } else {
      setMessages(data || []);
    }
    setLoading(false);
  };

  const fetchPatients = async () => {
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, email')
      .eq('physician_id', user!.id)
      .order('last_name', { ascending: true });
    
    setPatients(data || []);
  };

  const markAsRead = async (messageId: string) => {
    // fire-and-forget: a read receipt; if it fails the message stays unread, which is the safe way round.
    const { error } = await supabase
      .from('portal_messages')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', messageId);
    if(error){toast({title:ui('Read receipt not saved'),description:ui('Please try opening the message again.'),variant:'destructive'});return;}
    
    setMessages(messages.map(m => 
      m.id === messageId ? { ...m, is_read: true } : m
    ));
  };

  const handleViewMessage = async (message: PortalMessage) => {
    setSelectedMessage(message);
    const patient = patients.find(p => p.id === message.patient_id);
    setSelectedPatient(patient || null);
    if (!message.is_read && message.sender_type === 'patient') {
      await markAsRead(message.id);
    }
  };

  const handleSendMessage = async () => {
    if (!newPatientId || !newSubject.trim() || !newContent.trim()) {
      toast({
        title: "Missing information",
        description: "Please fill in all fields",
        variant: "destructive",
      });
      return;
    }

    setSending(true);

    const { error } = await supabase
      .from('portal_messages')
      .insert({
        patient_id: newPatientId,
        physician_id: user!.id,
        sender_type: 'physician',
        subject: newSubject,
        content: newContent,
        is_read: false,
      });

    if (error) {
      toast({
        title: "Error",
        description: "Failed to send message",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Message sent",
        description: "Your message has been sent to the patient",
      });
      setNewPatientId('');
      setNewSubject('');
      setNewContent('');
      setIsComposing(false);
      fetchMessages();
    }

    setSending(false);
  };

  const sendReply = async (content: string, source: 'manual' | 'ai-draft' = 'manual') => {
    if (!content.trim() || !selectedMessage) return false;

    const { error } = await supabase
      .from('portal_messages')
      .insert({
        patient_id: selectedMessage.patient_id,
        physician_id: user!.id,
        sender_type: 'physician',
        subject: selectedMessage.subject.startsWith('Re:') ? selectedMessage.subject : `Re: ${selectedMessage.subject}`,
        content,
        is_read: false,
      });

    if (error) {
      toast({ title: "Error", description: "Failed to send reply", variant: "destructive" });
      return false;
    }

    // Clear suggested_reply once an AI-drafted reply has been sent so it isn't re-offered
    if (source === 'ai-draft' && selectedMessage.suggested_reply) {
      // Housekeeping after a reply that has already been sent successfully, so
      // a failure costs a stale draft being offered again rather than anything
      // reaching the patient twice. Logged rather than surfaced.
      const { error: clearError } = await supabase
        .from('portal_messages')
        .update({ suggested_reply: null })
        .eq('id', selectedMessage.id);
      if (clearError) {
        console.error('could not clear the used AI draft', clearError);
      }
    }

    toast({
      title: "Reply sent",
      description: source === 'ai-draft' ? "AI-drafted reply sent to patient" : "Your reply has been sent",
    });
    return true;
  };

  const handleReply = async () => {
    if (!replyContent.trim() || !selectedMessage) return;
    setSending(true);
    const ok = await sendReply(replyContent, 'manual');
    if (ok) {
      setReplyContent('');
      fetchMessages();
    }
    setSending(false);
  };

  const handleSendAiDraft = async () => {
    if (!selectedMessage?.suggested_reply) return;
    setSending(true);
    const ok = await sendReply(selectedMessage.suggested_reply, 'ai-draft');
    if (ok) {
      setReplyContent('');
      setSelectedMessage({ ...selectedMessage, suggested_reply: null });
      fetchMessages();
    }
    setSending(false);
  };

  const getPatientName = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    return patient ? `${patient.first_name} ${patient.last_name}` : 'Unknown Patient';
  };

  const unreadCount = messages.filter(m => !m.is_read && m.sender_type === 'patient').length;

  // Group messages by patient
  const messagesByPatient = messages.reduce((acc, msg) => {
    if (!acc[msg.patient_id]) {
      acc[msg.patient_id] = [];
    }
    acc[msg.patient_id].push(msg);
    return acc;
  }, {} as Record<string, PortalMessage[]>);

  if (loading) {
    return (
      <div className="p-6">
        <TableSkeleton rows={5} />
      </div>
    );
  }

  // Message detail view
  if (selectedMessage) {
    return (
      <div className="p-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelectedMessage(null)}>
                <ArrowLeft className="h-4 w-4 mr-1" />
                Back
              </Button>
            </div>
            <div className="flex items-center gap-2 mt-2">
              <User className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">{getPatientName(selectedMessage.patient_id)}</span>
            </div>
            <CardTitle className="mt-2">{selectedMessage.subject}</CardTitle>
            <CardDescription className="flex items-center gap-2">
              <Clock className="h-4 w-4" />
              {format(new Date(selectedMessage.created_at), 'MMM d, yyyy h:mm a')}
              <span>•</span>
              <span>From: {selectedMessage.sender_type === 'physician' ? 'You' : 'Patient'}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {(selectedMessage.category || selectedMessage.urgency) && (
              <div className="flex items-center gap-2 flex-wrap">
                {selectedMessage.urgency && (
                  <Badge className={URGENCY_STYLES[selectedMessage.urgency] ?? ""}>
                    {selectedMessage.urgency.toUpperCase()}
                  </Badge>
                )}
                {selectedMessage.category && (
                  <Badge variant="outline">{CATEGORY_LABELS[selectedMessage.category] ?? selectedMessage.category}</Badge>
                )}
              </div>
            )}
            <div className="bg-muted/50 rounded-lg p-4 whitespace-pre-wrap">
              {selectedMessage.content}
            </div>

            {selectedMessage.suggested_reply && selectedMessage.sender_type === 'patient' && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Sparkles className="h-4 w-4 text-primary" />
                  AI suggested reply
                </div>
                <p className="text-sm whitespace-pre-wrap">{selectedMessage.suggested_reply}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setReplyContent(selectedMessage.suggested_reply ?? '')}>
                    Use this draft
                  </Button>
                  <Button size="sm" onClick={handleSendAiDraft} disabled={sending}>
                    <Send className="h-4 w-4 mr-2" />
                    {sending ? 'Sending...' : 'Send reply'}
                  </Button>
                </div>
              </div>
            )}

            {/* Reply section */}
            <div className="space-y-4 border-t pt-4">
              <div className="flex items-center justify-between">
                <Label>Reply</Label>
                {selectedMessage.sender_type === 'patient' && (
                  <Button size="sm" variant="ghost" onClick={draftReply} disabled={drafting}>
                    {drafting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Wand2 className="h-4 w-4 mr-2" />}
                    Draft with AI
                  </Button>
                )}
              </div>
              <Textarea
                placeholder="Type your reply..."
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
                rows={4}
              />
              <Button onClick={handleReply} disabled={sending || !replyContent.trim()}>
                <Send className="h-4 w-4 mr-2" />
                {sending ? 'Sending...' : 'Send Reply'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <MessageSquare className="h-6 w-6" />
            Patient Messages
            {unreadCount > 0 && (
              <Badge variant="destructive">{unreadCount} new</Badge>
            )}
          </h1>
          <p className="text-muted-foreground">Secure messaging with patients via the portal</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={triageInbox} disabled={triaging}>
            {triaging ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
            Triage inbox
          </Button>
          <Dialog open={isComposing} onOpenChange={setIsComposing}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4 mr-2" />
                New Message
              </Button>
            </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>New Message</DialogTitle>
              <DialogDescription>
                Send a secure message to a patient
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="patient">Patient</Label>
                <Select value={newPatientId} onValueChange={setNewPatientId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id}>
                        {patient.first_name} {patient.last_name}
                        {patient.email && ` (${patient.email})`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="subject">Subject</Label>
                <Input
                  id="subject"
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Message subject"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="content">Message</Label>
                <Textarea
                  id="content"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Type your message..."
                  rows={6}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setIsComposing(false)}>
                  Cancel
                </Button>
                <Button onClick={handleSendMessage} disabled={sending}>
                  <Send className="h-4 w-4 mr-2" />
                  {sending ? 'Sending...' : 'Send'}
                </Button>
              </div>
            </div>
          </DialogContent>
          </Dialog>
        </div>
      </div>

      {messages.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <MessageSquare className="h-12 w-12 mx-auto mb-4 text-muted-foreground opacity-50" />
            <h3 className="font-semibold mb-2">No messages yet</h3>
            <p className="text-muted-foreground mb-4">
              Start a conversation with your patients
            </p>
            <Button onClick={() => setIsComposing(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Send First Message
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {messages.map((message) => (
                <div
                  key={message.id}
                  onClick={() => handleViewMessage(message)}
                  className={`p-4 cursor-pointer hover:bg-muted/50 transition-colors ${
                    !message.is_read && message.sender_type === 'patient'
                      ? 'bg-primary/5'
                      : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <User className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium text-sm">
                          {getPatientName(message.patient_id)}
                        </span>
                        {!message.is_read && message.sender_type === 'patient' && (
                          <Badge variant="default" className="text-xs">New</Badge>
                        )}
                        {message.urgency && (
                          <Badge className={`text-xs ${URGENCY_STYLES[message.urgency] ?? ""}`}>
                            {message.urgency}
                          </Badge>
                        )}
                        {message.category && (
                          <Badge variant="outline" className="text-xs">
                            {CATEGORY_LABELS[message.category] ?? message.category}
                          </Badge>
                        )}
                      </div>
                      <div className={`font-medium ${!message.is_read && message.sender_type === 'patient' ? 'text-primary' : ''}`}>
                        {message.subject}
                      </div>
                      <p className="text-sm text-muted-foreground truncate mt-1">
                        {message.content}
                      </p>
                    </div>
                    <div className="text-xs text-muted-foreground whitespace-nowrap">
                      {format(new Date(message.created_at), 'MMM d')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
