import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { 
  Star, TrendingUp, TrendingDown, Users, MessageSquare, 
  ThumbsUp, ThumbsDown, Reply, BarChart3 
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { format } from 'date-fns';

interface PatientFeedback {
  id: string;
  patient_id: string | null;
  overall_rating: number | null;
  nps_score: number | null;
  wait_time_rating: number | null;
  provider_rating: number | null;
  staff_rating: number | null;
  facility_rating: number | null;
  comments: string | null;
  would_recommend: boolean | null;
  response_text: string | null;
  responded_at: string | null;
  created_at: string;
}

export function PatientFeedbackView() {
  const { user } = useAuth();
  const [feedback, setFeedback] = useState<PatientFeedback[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedFeedback, setSelectedFeedback] = useState<PatientFeedback | null>(null);
  const [responseText, setResponseText] = useState('');
  const [isResponding, setIsResponding] = useState(false);

  useEffect(() => {
    fetchFeedback();
  }, []);

  const fetchFeedback = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await api
        .from('patient_feedback')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setFeedback(data || []);
    } catch (error) {
      console.error('Error fetching feedback:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const respondToFeedback = async () => {
    if (!selectedFeedback || !responseText.trim()) return;

    setIsResponding(true);
    try {
      const { error } = await api
        .from('patient_feedback')
        .update({
          response_text: responseText,
          responded_by: user?.id,
          responded_at: new Date().toISOString()
        })
        .eq('id', selectedFeedback.id);

      if (error) throw error;

      toast.success('Response saved');
      setResponseText('');
      setSelectedFeedback(null);
      fetchFeedback();
    } catch (error) {
      console.error('Error responding to feedback:', error);
      toast.error('Failed to save response');
    } finally {
      setIsResponding(false);
    }
  };

  // Calculate metrics
  const avgOverall = feedback.length 
    ? (feedback.reduce((sum, f) => sum + (f.overall_rating || 0), 0) / feedback.filter(f => f.overall_rating).length).toFixed(1)
    : 0;
  
  const avgNps = feedback.length
    ? (feedback.reduce((sum, f) => sum + (f.nps_score || 0), 0) / feedback.filter(f => f.nps_score !== null).length).toFixed(1)
    : 0;

  const promoters = feedback.filter(f => f.nps_score !== null && f.nps_score >= 9).length;
  const detractors = feedback.filter(f => f.nps_score !== null && f.nps_score <= 6).length;
  const npsTotal = feedback.filter(f => f.nps_score !== null).length;
  const npsScore = npsTotal > 0 
    ? Math.round(((promoters - detractors) / npsTotal) * 100) 
    : 0;

  const wouldRecommendPercent = feedback.length
    ? Math.round((feedback.filter(f => f.would_recommend === true).length / feedback.filter(f => f.would_recommend !== null).length) * 100)
    : 0;

  const renderStars = (rating: number | null) => {
    if (!rating) return <span className="text-muted-foreground">-</span>;
    return (
      <div className="flex">
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            className={`h-4 w-4 ${
              star <= rating ? 'fill-yellow-400 text-warning' : 'text-muted-foreground'
            }`}
          />
        ))}
      </div>
    );
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-6 w-6 shrink-0 text-primary" />
          <h2 className="text-2xl font-bold">Patient Feedback</h2>
        </div>
        <Badge variant="outline">{feedback.length} {feedback.length === 1 ? 'response' : 'responses'}</Badge>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Avg. Rating</p>
                <p className="text-3xl font-bold">{avgOverall}</p>
              </div>
              <Star className="h-10 w-10 text-warning fill-yellow-400" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">NPS Score</p>
                <p className="text-3xl font-bold">{npsScore}</p>
              </div>
              {npsScore >= 50 ? (
                <TrendingUp className="h-10 w-10 text-success" />
              ) : (
                <TrendingDown className="h-10 w-10 text-destructive" />
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Would Recommend</p>
                <p className="text-3xl font-bold">{wouldRecommendPercent}%</p>
              </div>
              <ThumbsUp className="h-10 w-10 text-success" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Responses</p>
                <p className="text-3xl font-bold">{feedback.length}</p>
              </div>
              <Users className="h-10 w-10 text-primary" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Feedback List */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Feedback</CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[500px]">
            <div className="space-y-4">
              {feedback.map((item) => (
                <Card key={item.id} className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center gap-4">
                        {renderStars(item.overall_rating)}
                        <Badge 
                          variant={
                            item.nps_score !== null 
                              ? item.nps_score >= 9 
                                ? 'default' 
                                : item.nps_score <= 6 
                                  ? 'destructive' 
                                  : 'secondary'
                              : 'outline'
                          }
                        >
                          NPS: {item.nps_score ?? '-'}
                        </Badge>
                        {item.would_recommend !== null && (
                          item.would_recommend ? (
                            <ThumbsUp className="h-4 w-4 text-success" />
                          ) : (
                            <ThumbsDown className="h-4 w-4 text-destructive" />
                          )
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                        <div>
                          <span className="text-muted-foreground">Wait: </span>
                          {item.wait_time_rating || '-'}
                        </div>
                        <div>
                          <span className="text-muted-foreground">Provider: </span>
                          {item.provider_rating || '-'}
                        </div>
                        <div>
                          <span className="text-muted-foreground">Staff: </span>
                          {item.staff_rating || '-'}
                        </div>
                        <div>
                          <span className="text-muted-foreground">Facility: </span>
                          {item.facility_rating || '-'}
                        </div>
                      </div>

                      {item.comments && (
                        <p className="text-sm border-l-2 pl-3 italic">
                          "{item.comments}"
                        </p>
                      )}

                      {item.response_text && (
                        <div className="bg-muted p-2 rounded text-sm">
                          <p className="font-medium text-xs text-muted-foreground mb-1">
                            Response ({item.responded_at ? format(new Date(item.responded_at), 'MMM d') : ''}):
                          </p>
                          {item.response_text}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-row items-center gap-2 sm:flex-col sm:items-end">
                      <span className="text-xs text-muted-foreground">
                        {format(new Date(item.created_at), 'MMM d, yyyy')}
                      </span>
                      {!item.response_text && item.comments && (
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button 
                              size="sm" 
                              variant="outline"
                              onClick={() => setSelectedFeedback(item)}
                            >
                              <Reply className="h-4 w-4 mr-1" />
                              Respond
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader>
                              <DialogTitle>Respond to Feedback</DialogTitle>
                            </DialogHeader>
                            <div className="space-y-4">
                              <div className="bg-muted p-3 rounded">
                                <p className="text-sm italic">"{item.comments}"</p>
                              </div>
                              <Textarea
                                value={responseText}
                                onChange={(e) => setResponseText(e.target.value)}
                                placeholder="Type your response..."
                                className="min-h-[100px]"
                              />
                              <Button 
                                onClick={respondToFeedback}
                                disabled={isResponding || !responseText.trim()}
                                className="w-full"
                              >
                                <MessageSquare className="h-4 w-4 mr-2" />
                                {isResponding ? 'Saving...' : 'Save Response'}
                              </Button>
                            </div>
                          </DialogContent>
                        </Dialog>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
              {feedback.length === 0 && (
                <p className="text-center text-muted-foreground py-8">
                  No feedback received yet
                </p>
              )}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
