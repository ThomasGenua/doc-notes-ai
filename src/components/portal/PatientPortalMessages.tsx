import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { MessageSquare, Plus, Send, ArrowLeft } from 'lucide-react';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface PatientPortalMessagesProps {
  patientId: string;
}

interface Message {
  id: string;
  subject: string;
  content: string;
  sender_type: string;
  is_read: boolean;
  created_at: string;
  physician_id: string;
}

export default function PatientPortalMessages({ patientId }: PatientPortalMessagesProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [isComposing, setIsComposing] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newContent, setNewContent] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [sending, setSending] = useState(false);
  const { toast } = useToast();
  const ui = useUiTranslation();

  useEffect(() => {
    fetchMessages();
  }, [patientId]);

  const fetchMessages = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('portal_messages')
      .select('*')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching messages:', error);
    } else {
      setMessages(data || []);
    }
    setLoading(false);
  };

  const markAsRead = async (messageId: string) => {
    // fire-and-forget: a read receipt; if it fails the message stays unread, which is the safe way round.
    const { error } = await supabase
      .from('portal_messages')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', messageId);
    if(error){toast({title:ui('Read receipt not saved'),description:ui('You can still read the message. Please try opening it again.'),variant:'destructive'});return;}
    
    setMessages(messages.map(m => 
      m.id === messageId ? { ...m, is_read: true } : m
    ));
  };

  const handleViewMessage = async (message: Message) => {
    setSelectedMessage(message);
    if (!message.is_read && message.sender_type === 'physician') {
      await markAsRead(message.id);
    }
  };

  const handleSendMessage = async () => {
    if (!newSubject.trim() || !newContent.trim()) {
      toast({
        title: "Missing information",
        description: "Please fill in both subject and message",
        variant: "destructive",
      });
      return;
    }

    setSending(true);

    // Get the physician_id from an existing message or the patient record
    let physicianId = messages[0]?.physician_id;
    
    if (!physicianId) {
      // Fetch from patient record
      const { data: patient } = await supabase
        .from('patients')
        .select('physician_id')
        .eq('id', patientId)
        .single();
      
      physicianId = patient?.physician_id;
    }

    if (!physicianId) {
      toast({
        title: "Error",
        description: "Could not find your healthcare provider",
        variant: "destructive",
      });
      setSending(false);
      return;
    }

    const { error } = await supabase
      .from('portal_messages')
      .insert({
        patient_id: patientId,
        physician_id: physicianId,
        sender_type: 'patient',
        subject: newSubject,
        content: newContent,
        is_read: false,
      });

    if (error) {
      toast({
        title: "Error",
        description: "Failed to send message. Please try again.",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Message sent",
        description: "Your message has been sent to your healthcare provider",
      });
      setNewSubject('');
      setNewContent('');
      setIsComposing(false);
      fetchMessages();
    }

    setSending(false);
  };

  const handleReply = async () => {
    if (!replyContent.trim() || !selectedMessage) return;

    setSending(true);

    const { error } = await supabase
      .from('portal_messages')
      .insert({
        patient_id: patientId,
        physician_id: selectedMessage.physician_id,
        sender_type: 'patient',
        subject: `Re: ${selectedMessage.subject}`,
        reply_to_message_id: selectedMessage.sender_type==='physician'?selectedMessage.id:null,
        content: replyContent,
        is_read: false,
      });

    if (error) {
      toast({
        title: "Error",
        description: "Failed to send reply. Please try again.",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Reply sent",
        description: "Your reply has been sent",
      });
      setReplyContent('');
      fetchMessages();
    }

    setSending(false);
  };

  const unreadCount = messages.filter(m => !m.is_read && m.sender_type === 'physician').length;

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          Loading messages...
        </CardContent>
      </Card>
    );
  }

  // Message detail view
  if (selectedMessage) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelectedMessage(null)}>
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back
            </Button>
          </div>
          <CardTitle className="mt-2">{selectedMessage.subject}</CardTitle>
          <CardDescription>
            From: {selectedMessage.sender_type === 'physician' ? 'Your Healthcare Provider' : 'You'} • 
            {format(new Date(selectedMessage.created_at), ' MMM d, yyyy h:mm a')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="bg-muted/50 rounded-lg p-4 whitespace-pre-wrap">
            {selectedMessage.content}
          </div>

          {/* Reply section */}
          <div className="space-y-4 border-t pt-4">
            <Label>Reply</Label>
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
    );
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5" />
              Secure Messages
              {unreadCount > 0 && (
                <Badge variant="destructive">{unreadCount} new</Badge>
              )}
            </CardTitle>
            <CardDescription>Communicate securely with your healthcare team</CardDescription>
          </div>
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
                  Send a secure message to your healthcare provider
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                <div className="space-y-2">
                  <Label htmlFor="subject">Subject</Label>
                  <Input
                    id="subject"
                    value={newSubject}
                    onChange={(e) => setNewSubject(e.target.value)}
                    placeholder="What is this regarding?"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="message">Message</Label>
                  <Textarea
                    id="message"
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
      </CardHeader>
      <CardContent>
        {messages.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <MessageSquare className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>No messages yet</p>
            <p className="text-sm">Send a message to your healthcare provider</p>
          </div>
        ) : (
          <div className="space-y-2">
            {messages.map((message) => (
              <div
                key={message.id}
                onClick={() => handleViewMessage(message)}
                className={`p-4 border rounded-lg cursor-pointer hover:bg-muted/50 transition-colors ${
                  !message.is_read && message.sender_type === 'physician' 
                    ? 'bg-primary/5 border-primary/20' 
                    : ''
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`font-medium ${!message.is_read && message.sender_type === 'physician' ? 'text-primary' : ''}`}>
                        {message.subject}
                      </span>
                      {!message.is_read && message.sender_type === 'physician' && (
                        <Badge variant="default" className="text-xs">New</Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground truncate mt-1">
                      {message.content}
                    </p>
                    <p className="text-xs text-muted-foreground mt-2">
                      {message.sender_type === 'physician' ? 'From: Healthcare Provider' : 'From: You'} • 
                      {format(new Date(message.created_at), ' MMM d, yyyy')}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
