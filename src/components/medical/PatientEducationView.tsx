import { useState } from 'react';
import { Search, BookOpen, Printer, Send, ExternalLink, Heart, Activity, Brain, Pill } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

interface EducationResource {
  id: string;
  title: string;
  description: string;
  category: string;
  readingTime: string;
  languages: string[];
  content: string;
  keywords: string[];
}

const educationLibrary: EducationResource[] = [
  {
    id: 'diabetes-101',
    title: 'Understanding Type 2 Diabetes',
    description: 'Learn about blood sugar management, diet, and lifestyle changes for diabetes control.',
    category: 'Diabetes',
    readingTime: '5 min',
    languages: ['English', 'Spanish'],
    keywords: ['diabetes', 'blood sugar', 'a1c', 'glucose', 'insulin'],
    content: `
# Understanding Type 2 Diabetes

## What is Type 2 Diabetes?
Type 2 diabetes is a chronic condition that affects how your body processes blood sugar (glucose). Your body either resists the effects of insulin or doesn't produce enough insulin to maintain normal glucose levels.

## Key Numbers to Know
- **Fasting blood sugar goal:** 80-130 mg/dL
- **A1c goal:** Less than 7%
- **Blood pressure goal:** Less than 130/80 mmHg

## Lifestyle Changes
1. **Eat balanced meals** with vegetables, lean proteins, and whole grains
2. **Exercise regularly** - aim for 150 minutes per week
3. **Monitor your blood sugar** as directed by your doctor
4. **Take medications** as prescribed
5. **Attend regular check-ups** including eye and foot exams

## Warning Signs of High Blood Sugar
- Increased thirst
- Frequent urination
- Fatigue
- Blurred vision

## Warning Signs of Low Blood Sugar
- Shakiness
- Sweating
- Confusion
- Fast heartbeat

**Contact your doctor immediately if you experience severe symptoms.**
    `,
  },
  {
    id: 'hypertension-mgmt',
    title: 'Managing High Blood Pressure',
    description: 'Tips for controlling hypertension through diet, exercise, and medication.',
    category: 'Heart Health',
    readingTime: '4 min',
    languages: ['English', 'Spanish', 'Chinese'],
    keywords: ['hypertension', 'blood pressure', 'heart', 'salt', 'dash diet'],
    content: `
# Managing High Blood Pressure

## Understanding Blood Pressure
Blood pressure is the force of blood pushing against your artery walls. High blood pressure (hypertension) can damage your heart and blood vessels over time.

## Blood Pressure Categories
- **Normal:** Less than 120/80 mmHg
- **Elevated:** 120-129/<80 mmHg
- **Stage 1 Hypertension:** 130-139/80-89 mmHg
- **Stage 2 Hypertension:** 140+/90+ mmHg

## The DASH Diet
Follow the DASH (Dietary Approaches to Stop Hypertension) diet:
- Eat plenty of fruits, vegetables, and whole grains
- Choose low-fat dairy products
- Limit sodium to less than 2,300 mg per day
- Reduce saturated fats and sweets

## Lifestyle Tips
1. **Maintain a healthy weight**
2. **Exercise regularly** (30 minutes most days)
3. **Limit alcohol** to 1-2 drinks per day
4. **Don't smoke**
5. **Manage stress** through relaxation techniques
6. **Take medications** exactly as prescribed

## Home Monitoring
Check your blood pressure at the same time each day. Keep a log to share with your doctor.
    `,
  },
  {
    id: 'asthma-care',
    title: 'Asthma Action Plan',
    description: 'How to manage asthma symptoms and use inhalers correctly.',
    category: 'Respiratory',
    readingTime: '6 min',
    languages: ['English', 'Spanish'],
    keywords: ['asthma', 'inhaler', 'breathing', 'wheeze', 'bronchodilator'],
    content: `
# Asthma Action Plan

## Understanding Your Zones

### Green Zone (Doing Well)
- No symptoms
- Peak flow: 80-100% of personal best
- Continue daily controller medications

### Yellow Zone (Getting Worse)
- Coughing, wheezing, chest tightness
- Peak flow: 50-80% of personal best
- Take quick-relief inhaler
- Continue controller medications
- Call doctor if symptoms persist

### Red Zone (Medical Alert!)
- Severe symptoms
- Peak flow: Below 50% of personal best
- Take quick-relief inhaler immediately
- Call 911 or go to emergency room

## Using Your Inhaler Correctly
1. Shake the inhaler well
2. Breathe out completely
3. Put the mouthpiece in your mouth
4. Press down and breathe in slowly
5. Hold your breath for 10 seconds
6. Wait 1 minute before second puff if needed

## Avoid Triggers
Common asthma triggers include:
- Dust and dust mites
- Pet dander
- Pollen
- Smoke
- Cold air
- Exercise (use inhaler before)
    `,
  },
  {
    id: 'cholesterol-facts',
    title: 'Cholesterol & Heart Health',
    description: 'Understanding cholesterol numbers and how to improve them.',
    category: 'Heart Health',
    readingTime: '4 min',
    languages: ['English'],
    keywords: ['cholesterol', 'ldl', 'hdl', 'triglycerides', 'statin'],
    content: `
# Cholesterol & Heart Health

## What is Cholesterol?
Cholesterol is a waxy substance in your blood. Your body needs it to build cells, but too much can cause problems.

## Know Your Numbers
- **Total Cholesterol:** Less than 200 mg/dL
- **LDL ("Bad") Cholesterol:** Less than 100 mg/dL
- **HDL ("Good") Cholesterol:** 60 mg/dL or higher
- **Triglycerides:** Less than 150 mg/dL

## Heart-Healthy Eating
- Choose lean meats and fish
- Eat more fiber (oatmeal, beans, fruits)
- Use olive oil instead of butter
- Limit fried and processed foods
- Eat nuts in moderation

## Medications (Statins)
If prescribed a statin:
- Take it at the same time each day
- Report muscle pain or weakness to your doctor
- Get regular blood tests as directed
- Continue healthy lifestyle changes

## Exercise Benefits
Regular exercise can:
- Raise HDL (good) cholesterol
- Lower LDL (bad) cholesterol
- Improve heart health overall
    `,
  },
  {
    id: 'depression-support',
    title: 'Understanding Depression',
    description: 'Recognizing symptoms and finding support for depression.',
    category: 'Mental Health',
    readingTime: '5 min',
    languages: ['English', 'Spanish'],
    keywords: ['depression', 'mental health', 'anxiety', 'mood', 'therapy'],
    content: `
# Understanding Depression

## What is Depression?
Depression is more than feeling sad. It's a medical condition that affects how you feel, think, and handle daily activities.

## Common Symptoms
- Persistent sad or empty mood
- Loss of interest in activities you once enjoyed
- Changes in appetite or weight
- Sleep problems (too much or too little)
- Fatigue or loss of energy
- Difficulty concentrating
- Feelings of worthlessness
- Thoughts of death or suicide

## Getting Help
Depression is treatable. Treatment options include:
- **Therapy** (counseling, cognitive behavioral therapy)
- **Medication** (antidepressants)
- **Combination** of therapy and medication
- **Support groups**

## Self-Care Tips
1. Stay connected with friends and family
2. Exercise regularly
3. Maintain a routine
4. Set realistic goals
5. Avoid alcohol and drugs
6. Get enough sleep

## Crisis Resources
If you're in crisis:
- **National Suicide Prevention Lifeline:** 988
- **Crisis Text Line:** Text HOME to 741741

**You are not alone. Help is available.**
    `,
  },
  {
    id: 'medication-safety',
    title: 'Medication Safety Tips',
    description: 'How to take medications safely and avoid common mistakes.',
    category: 'General',
    readingTime: '3 min',
    languages: ['English', 'Spanish', 'Chinese'],
    keywords: ['medication', 'pills', 'prescription', 'safety', 'interactions'],
    content: `
# Medication Safety Tips

## Before Taking Any Medication
- Tell your doctor about ALL medications you take
- Include vitamins, supplements, and over-the-counter drugs
- Mention any allergies or past reactions

## Taking Medications Correctly
1. **Read the label** carefully
2. **Take at the right time** as prescribed
3. **Don't skip doses**
4. **Don't double up** if you miss a dose
5. **Complete the full course** of antibiotics

## Storage Tips
- Keep medications in their original containers
- Store in a cool, dry place (unless refrigeration is required)
- Keep out of reach of children
- Check expiration dates regularly

## Warning Signs to Report
Contact your doctor if you experience:
- Rash or hives
- Difficulty breathing
- Severe nausea or vomiting
- Unusual bleeding or bruising
- Confusion or dizziness

## Drug Interactions
Some medications don't mix well with:
- Other prescription drugs
- Over-the-counter medications
- Certain foods (like grapefruit)
- Alcohol

**Always ask your pharmacist about interactions.**
    `,
  },
];

const categoryIcons: Record<string, typeof Heart> = {
  'Diabetes': Activity,
  'Heart Health': Heart,
  'Respiratory': Activity,
  'Mental Health': Brain,
  'General': Pill,
};

export function PatientEducationView() {
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedResource, setSelectedResource] = useState<EducationResource | null>(null);
  const [activeCategory, setActiveCategory] = useState('all');

  const categories = ['all', ...new Set(educationLibrary.map(r => r.category))];

  const filteredResources = educationLibrary.filter(resource => {
    const matchesSearch = searchQuery === '' || 
      resource.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      resource.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      resource.keywords.some(k => k.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesCategory = activeCategory === 'all' || resource.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const handlePrint = (resource: EducationResource) => {
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`
        <html>
          <head>
            <title>${resource.title}</title>
            <style>
              body { font-family: Arial, sans-serif; padding: 40px; max-width: 800px; margin: 0 auto; }
              h1 { color: #1e40af; border-bottom: 2px solid #1e40af; padding-bottom: 10px; }
              h2 { color: #374151; margin-top: 24px; }
              h3 { color: #4b5563; }
              ul, ol { margin-left: 20px; }
              li { margin-bottom: 8px; }
              strong { color: #1f2937; }
              .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; }
            </style>
          </head>
          <body>
            ${resource.content.replace(/^# /gm, '<h1>').replace(/\n# /g, '</h1><h1>').replace(/## /g, '</h1><h2>').replace(/### /g, '</h2><h3>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n- /g, '<li>').replace(/\n\d\. /g, '<li>').replace(/\n\n/g, '</p><p>')}
            <div class="footer">
              <p>This information is for educational purposes only. Always consult your healthcare provider for medical advice.</p>
              <p>Printed from MedAssist EHR - ${new Date().toLocaleDateString()}</p>
            </div>
          </body>
        </html>
      `);
      printWindow.document.close();
      printWindow.print();
    }
    toast({ title: 'Print Preview', description: 'Document opened for printing.' });
  };

  const handleSendToPortal = (resource: EducationResource) => {
    toast({ 
      title: 'Sent to Patient Portal', 
      description: `"${resource.title}" has been shared with the patient.` 
    });
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <BookOpen className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-foreground">Patient Education Library</h1>
            <p className="text-sm text-muted-foreground">Printable handouts and resources by condition</p>
          </div>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by condition, topic, or keyword..."
            className="pl-10"
          />
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden flex">
        {/* Left Panel - Resource List */}
        <div className="w-1/2 border-r border-border flex flex-col">
          <Tabs value={activeCategory} onValueChange={setActiveCategory} className="flex-1 flex flex-col">
            <TabsList className="w-full justify-start p-2 bg-transparent border-b border-border rounded-none h-auto flex-wrap gap-1">
              {categories.map(cat => (
                <TabsTrigger 
                  key={cat} 
                  value={cat}
                  className="text-sm capitalize data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                >
                  {cat === 'all' ? 'All Topics' : cat}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={activeCategory} className="flex-1 overflow-y-auto p-4 mt-0 scrollbar-thin">
              <div className="grid gap-3">
                {filteredResources.map(resource => {
                  const IconComponent = categoryIcons[resource.category] || BookOpen;
                  return (
                    <Card 
                      key={resource.id}
                      className={cn(
                        "cursor-pointer transition-all hover:shadow-md",
                        selectedResource?.id === resource.id && "ring-2 ring-primary"
                      )}
                      onClick={() => setSelectedResource(resource)}
                    >
                      <CardContent className="p-4">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                            <IconComponent className="w-5 h-5 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-medium text-foreground">{resource.title}</h3>
                            <p className="text-sm text-muted-foreground line-clamp-2">{resource.description}</p>
                            <div className="flex items-center gap-2 mt-2">
                              <Badge variant="outline" className="text-xs">{resource.category}</Badge>
                              <span className="text-xs text-muted-foreground">{resource.readingTime} read</span>
                              <span className="text-xs text-muted-foreground">
                                {resource.languages.length} language{resource.languages.length > 1 ? 's' : ''}
                              </span>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
                {filteredResources.length === 0 && (
                  <div className="text-center py-8 text-muted-foreground">
                    No resources found matching your search.
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Right Panel - Resource Preview */}
        <div className="w-1/2 flex flex-col">
          {selectedResource ? (
            <>
              <div className="p-4 border-b border-border bg-accent/30">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-semibold text-foreground">{selectedResource.title}</h2>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant="outline">{selectedResource.category}</Badge>
                      {selectedResource.languages.map(lang => (
                        <Badge key={lang} variant="secondary" className="text-xs">{lang}</Badge>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => handlePrint(selectedResource)}>
                      <Printer className="w-4 h-4 mr-1" />
                      Print
                    </Button>
                    <Button variant="medical" size="sm" onClick={() => handleSendToPortal(selectedResource)}>
                      <Send className="w-4 h-4 mr-1" />
                      Send to Portal
                    </Button>
                  </div>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
                <div className="prose prose-sm max-w-none dark:prose-invert">
                  {selectedResource.content.split('\n').map((line, i) => {
                    if (line.startsWith('# ')) {
                      return <h1 key={i} className="text-xl font-bold text-foreground mt-0">{line.slice(2)}</h1>;
                    }
                    if (line.startsWith('## ')) {
                      return <h2 key={i} className="text-lg font-semibold text-foreground mt-6">{line.slice(3)}</h2>;
                    }
                    if (line.startsWith('### ')) {
                      return <h3 key={i} className="text-base font-medium text-foreground mt-4">{line.slice(4)}</h3>;
                    }
                    if (line.startsWith('- ')) {
                      return <li key={i} className="text-muted-foreground ml-4">{line.slice(2).replace(/\*\*([^*]+)\*\*/g, '<strong class="text-foreground">$1</strong>')}</li>;
                    }
                    if (line.match(/^\d\. /)) {
                      return <li key={i} className="text-muted-foreground ml-4 list-decimal">{line.slice(3).replace(/\*\*([^*]+)\*\*/g, '<strong class="text-foreground">$1</strong>')}</li>;
                    }
                    if (line.trim() === '') {
                      return <br key={i} />;
                    }
                    return (
                      <p key={i} className="text-muted-foreground" dangerouslySetInnerHTML={{
                        __html: line.replace(/\*\*([^*]+)\*\*/g, '<strong class="text-foreground">$1</strong>')
                      }} />
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground">
              <div className="text-center">
                <BookOpen className="w-12 h-12 mx-auto mb-4 opacity-50" />
                <p>Select a resource to preview</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
