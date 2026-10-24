import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { 
  MessageSquare, Send, Mail, MailOpen, AlertCircle, 
  User, Clock, Reply, Trash2, Plus, Search, Filter 
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { format } from 'date-fns';

interface ProviderMessage {
  id: string;
  sender_id: string;
  recipient_id: string;
  subject: string;
  content: string;
  priority: string;
  is_read: boolean;
  read_at: string | null;
  patient_id: string | null;
  created_at: string;
  parent_message_id: string | null;
}

interface Provider {
  id: string;
  full_name: string;
  role: string;
}

export function ProviderMessaging() {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ProviderMessage[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<ProviderMessage | null>(null);
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread' | 'sent'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  // Compose form state
  const [composeRecipient, setComposeRecipient] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeContent, setComposeContent] = useState('');
  const [composePriority, setComposePriority] = useState('normal');

  useEffect(() => {
    fetchMessages();
    fetchProviders();
  }, [user]);

  const fetchMessages = async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('provider_messages')
        .select('*')
        .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setMessages(data || []);
    } catch (error) {
      console.error('Error fetching messages:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchProviders = async () => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('user_id, full_name');

      if (error) throw error;
      setProviders((data || []).map(p => ({
        id: p.user_id,
        full_name: p.full_name || 'Unknown',
        role: 'Provider'
      })));
    } catch (error) {
      console.error('Error fetching providers:', error);
    }
  };

  const sendMessage = async () => {
    if (!user || !composeRecipient || !composeSubject || !composeContent) {
      toast.error('Please fill in all required fields');
      return;
    }

    try {
      const { error } = await supabase
        .from('provider_messages')
        .insert({
          sender_id: user.id,
          recipient_id: composeRecipient,
          subject: composeSubject,
          content: composeContent,
          priority: composePriority
        });

      if (error) throw error;

      toast.success('Message sent successfully');
      setIsComposeOpen(false);
      setComposeRecipient('');
      setComposeSubject('');
      setComposeContent('');
      setComposePriority('normal');
      fetchMessages();
    } catch (error) {
      console.error('Error sending message:', error);
      toast.error('Failed to send message');
    }
  };

  const markAsRead = async (message: ProviderMessage) => {
    if (message.is_read || message.recipient_id !== user?.id) return;

    try {
      // fire-and-forget: a read receipt; if it fails the message stays unread, which is the safe way round.
      await supabase
        .from('provider_messages')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', message.id);

      setMessages(prev => prev.map(m => 
        m.id === message.id ? { ...m, is_read: true, read_at: new Date().toISOString() } : m
      ));
    } catch (error) {
      console.error('Error marking message as read:', error);
    }
  };

  const deleteMessage = async (id: string) => {
    try {
      const { error } = await supabase
        .from('provider_messages')
        .delete()
        .eq('id', id);

      if (error) throw error;

      toast.success('Message deleted');
      setMessages(prev => prev.filter(m => m.id !== id));
      setSelectedMessage(null);
    } catch (error) {
      console.error('Error deleting message:', error);
      toast.error('Failed to delete message');
    }
  };

  const getProviderName = (id: string) => {
    const provider = providers.find(p => p.id === id);
    return provider?.full_name || 'Unknown Provider';
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'urgent': return 'destructive';
      case 'high': return 'default';
      default: return 'secondary';
    }
  };

  const filteredMessages = messages.filter(m => {
    if (filter === 'unread' && (m.is_read || m.recipient_id !== user?.id)) return false;
    if (filter === 'sent' && m.sender_id !== user?.id) return false;
    if (searchTerm && !m.subject.toLowerCase().includes(searchTerm.toLowerCase())) return false;
    return true;
  });

  const unreadCount = messages.filter(m => !m.is_read && m.recipient_id === user?.id).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-6 w-6 text-primary" />
          <h2 className="text-2xl font-bold">Provider Messages</h2>
          {unreadCount > 0 && (
            <Badge variant="destructive">{unreadCount} unread</Badge>
          )}
        </div>
        <Dialog open={isComposeOpen} onOpenChange={setIsComposeOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              Compose
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>New Message</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>To</Label>
                <Select value={composeRecipient} onValueChange={setComposeRecipient}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select recipient" />
                  </SelectTrigger>
                  <SelectContent>
                    {providers.filter(p => p.id !== user?.id).map(provider => (
                      <SelectItem key={provider.id} value={provider.id}>
                        {provider.full_name} ({provider.role})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Select value={composePriority} onValueChange={setComposePriority}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Subject</Label>
                <Input
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Message subject"
                />
              </div>
              <div className="space-y-2">
                <Label>Message</Label>
                <Textarea
                  value={composeContent}
                  onChange={(e) => setComposeContent(e.target.value)}
                  placeholder="Type your message..."
                  className="min-h-[150px]"
                />
              </div>
              <Button onClick={sendMessage} className="w-full">
                <Send className="h-4 w-4 mr-2" />
                Send Message
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search messages..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={filter} onValueChange={(v: 'all' | 'unread' | 'sent') => setFilter(v)}>
          <SelectTrigger className="w-[150px]">
            <Filter className="h-4 w-4 mr-2" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Messages</SelectItem>
            <SelectItem value="unread">Unread</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">
              {filter === 'all' ? 'All Messages' : filter === 'unread' ? 'Unread' : 'Sent'}
              {' '}({filteredMessages.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[500px]">
              <div className="space-y-2">
                {filteredMessages.map(message => (
                  <Card
                    key={message.id}
                    className={`p-3 cursor-pointer transition-colors hover:bg-muted/50 ${
                      selectedMessage?.id === message.id ? 'border-primary' : ''
                    } ${!message.is_read && message.recipient_id === user?.id ? 'bg-primary/5' : ''}`}
                    onClick={() => {
                      setSelectedMessage(message);
                      markAsRead(message);
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {message.is_read || message.recipient_id !== user?.id ? (
                          <MailOpen className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <Mail className="h-4 w-4 text-primary" />
                        )}
                        <div>
                          <p className={`text-sm ${!message.is_read && message.recipient_id === user?.id ? 'font-semibold' : ''}`}>
                            {message.subject}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {message.sender_id === user?.id ? 'To: ' : 'From: '}
                            {message.sender_id === user?.id 
                              ? getProviderName(message.recipient_id)
                              : getProviderName(message.sender_id)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge variant={getPriorityColor(message.priority)} className="text-xs">
                          {message.priority}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {format(new Date(message.created_at), 'MMM d')}
                        </span>
                      </div>
                    </div>
                  </Card>
                ))}
                {filteredMessages.length === 0 && (
                  <p className="text-center text-muted-foreground py-8">No messages found</p>
                )}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            {selectedMessage ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">{selectedMessage.subject}</h3>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                      <User className="h-4 w-4" />
                      <span>
                        {selectedMessage.sender_id === user?.id ? 'To: ' : 'From: '}
                        {selectedMessage.sender_id === user?.id 
                          ? getProviderName(selectedMessage.recipient_id)
                          : getProviderName(selectedMessage.sender_id)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1">
                      <Clock className="h-3 w-3" />
                      <span>{format(new Date(selectedMessage.created_at), 'PPpp')}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setComposeRecipient(selectedMessage.sender_id);
                        setComposeSubject(`Re: ${selectedMessage.subject}`);
                        setIsComposeOpen(true);
                      }}
                    >
                      <Reply className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => deleteMessage(selectedMessage.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="border-t pt-4">
                  <p className="whitespace-pre-wrap">{selectedMessage.content}</p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-[400px] text-muted-foreground">
                <MessageSquare className="h-12 w-12 mb-4" />
                <p>Select a message to view</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
