import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Star, ThumbsUp, ThumbsDown, Send, CheckCircle } from 'lucide-react';
import { api } from '@/lib/api/client';
import { toast } from 'sonner';

interface PatientSatisfactionSurveyProps {
  appointmentId?: string;
  patientId: string;
  /** The clinic it is about, when known. Without one it goes to the patient's own physician. */
  practiceId?: string;
  onComplete?: () => void;
}

export function PatientSatisfactionSurvey({ 
  appointmentId, 
  patientId, 
  practiceId,
  onComplete 
}: PatientSatisfactionSurveyProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  
  const [overallRating, setOverallRating] = useState<number>(0);
  const [waitTimeRating, setWaitTimeRating] = useState<number>(0);
  const [providerRating, setProviderRating] = useState<number>(0);
  const [staffRating, setStaffRating] = useState<number>(0);
  const [facilityRating, setFacilityRating] = useState<number>(0);
  const [npsScore, setNpsScore] = useState<number | null>(null);
  const [wouldRecommend, setWouldRecommend] = useState<boolean | null>(null);
  const [comments, setComments] = useState('');

  const StarRating = ({ 
    value, 
    onChange, 
    label 
  }: { 
    value: number; 
    onChange: (v: number) => void; 
    label: string;
  }) => (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onChange(star)}
            className="p-1 hover:scale-110 transition-transform"
          >
            <Star
              className={`h-6 w-6 ${
                star <= value ? 'fill-yellow-400 text-warning' : 'text-muted-foreground'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );

  const handleSubmit = async () => {
    if (overallRating === 0) {
      toast.error('Please provide an overall rating');
      return;
    }

    setIsSubmitting(true);
    try {
      const { error } = await api
        .from('patient_feedback')
        .insert({
          practice_id: practiceId ?? null,
          patient_id: patientId,
          appointment_id: appointmentId,
          overall_rating: overallRating,
          wait_time_rating: waitTimeRating || null,
          provider_rating: providerRating || null,
          staff_rating: staffRating || null,
          facility_rating: facilityRating || null,
          nps_score: npsScore,
          would_recommend: wouldRecommend,
          comments: comments || null
        });

      if (error) throw error;

      setIsSubmitted(true);
      toast.success('Thank you for your feedback!');
      onComplete?.();
    } catch (error) {
      console.error('Error submitting feedback:', error);
      toast.error('Failed to submit feedback');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isSubmitted) {
    return (
      <Card>
        <CardContent className="py-12">
          <div className="flex flex-col items-center text-center">
            <CheckCircle className="h-16 w-16 text-success mb-4" />
            <h3 className="text-xl font-semibold mb-2">Thank You!</h3>
            <p className="text-muted-foreground">
              Your feedback helps us improve our services.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Patient Satisfaction Survey</CardTitle>
        <CardDescription>
          We value your feedback. Please take a moment to rate your recent visit.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <StarRating
          label="Overall Experience *"
          value={overallRating}
          onChange={setOverallRating}
        />

        <StarRating
          label="Wait Time"
          value={waitTimeRating}
          onChange={setWaitTimeRating}
        />

        <StarRating
          label="Your Provider"
          value={providerRating}
          onChange={setProviderRating}
        />

        <StarRating
          label="Office Staff"
          value={staffRating}
          onChange={setStaffRating}
        />

        <StarRating
          label="Facility/Office"
          value={facilityRating}
          onChange={setFacilityRating}
        />

        <div className="space-y-2">
          <Label>How likely are you to recommend us? (0-10)</Label>
          <div className="flex gap-1 flex-wrap">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((score) => (
              <button
                key={score}
                type="button"
                onClick={() => setNpsScore(score)}
                className={`w-9 h-9 rounded-md border text-sm font-medium transition-colors ${
                  npsScore === score
                    ? score <= 6
                      ? 'bg-destructive text-primary-foreground border-destructive'
                      : score <= 8
                      ? 'bg-warning text-primary-foreground border-warning'
                      : 'bg-success text-primary-foreground border-success'
                    : 'hover:bg-muted'
                }`}
              >
                {score}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Not likely</span>
            <span>Very likely</span>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Would you recommend us to friends and family?</Label>
          <RadioGroup
            value={wouldRecommend === null ? '' : wouldRecommend.toString()}
            onValueChange={(v) => setWouldRecommend(v === 'true')}
            className="flex gap-4"
          >
            <div className="flex items-center space-x-2">
              <RadioGroupItem value="true" id="recommend-yes" />
              <Label htmlFor="recommend-yes" className="flex items-center gap-1 cursor-pointer">
                <ThumbsUp className="h-4 w-4 text-success" /> Yes
              </Label>
            </div>
            <div className="flex items-center space-x-2">
              <RadioGroupItem value="false" id="recommend-no" />
              <Label htmlFor="recommend-no" className="flex items-center gap-1 cursor-pointer">
                <ThumbsDown className="h-4 w-4 text-destructive" /> No
              </Label>
            </div>
          </RadioGroup>
        </div>

        <div className="space-y-2">
          <Label>Additional Comments</Label>
          <Textarea
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            placeholder="Share any additional feedback about your visit..."
            className="min-h-[100px]"
          />
        </div>

        <Button 
          onClick={handleSubmit} 
          disabled={isSubmitting || overallRating === 0}
          className="w-full"
        >
          <Send className="h-4 w-4 mr-2" />
          {isSubmitting ? 'Submitting...' : 'Submit Feedback'}
        </Button>
      </CardContent>
    </Card>
  );
}
