import { useState, useEffect } from 'react';
import { ClipboardList, Plus, Sparkles, Beaker, Image, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

interface OrderSuggestion {
  id: string;
  name: string;
  type: 'lab' | 'imaging' | 'referral';
  category: string;
  rationale: string;
  priority: 'routine' | 'urgent' | 'stat';
}

interface OrderSuggestionsWidgetProps {
  diagnoses?: string[];
  patientAge?: number;
  patientGender?: string;
  onOrderSelected?: (orders: OrderSuggestion[]) => void;
}

// Evidence-based order suggestions by diagnosis/condition
const orderSuggestionsByCondition: Record<string, OrderSuggestion[]> = {
  'diabetes': [
    { id: 'dm-a1c', name: 'Hemoglobin A1c', type: 'lab', category: 'Metabolic', rationale: 'Monitor glycemic control every 3 months', priority: 'routine' },
    { id: 'dm-cmp', name: 'Comprehensive Metabolic Panel', type: 'lab', category: 'Chemistry', rationale: 'Assess renal function and electrolytes', priority: 'routine' },
    { id: 'dm-lipid', name: 'Lipid Panel', type: 'lab', category: 'Cardiovascular', rationale: 'Annual cardiovascular risk assessment', priority: 'routine' },
    { id: 'dm-urine', name: 'Urine Albumin/Creatinine Ratio', type: 'lab', category: 'Renal', rationale: 'Screen for diabetic nephropathy', priority: 'routine' },
    { id: 'dm-eye', name: 'Ophthalmology Referral', type: 'referral', category: 'Eye', rationale: 'Annual diabetic retinopathy screening', priority: 'routine' },
  ],
  'hypertension': [
    { id: 'htn-cmp', name: 'Comprehensive Metabolic Panel', type: 'lab', category: 'Chemistry', rationale: 'Monitor electrolytes and renal function', priority: 'routine' },
    { id: 'htn-lipid', name: 'Lipid Panel', type: 'lab', category: 'Cardiovascular', rationale: 'Cardiovascular risk assessment', priority: 'routine' },
    { id: 'htn-ua', name: 'Urinalysis', type: 'lab', category: 'Renal', rationale: 'Screen for proteinuria', priority: 'routine' },
    { id: 'htn-ekg', name: 'ECG/EKG', type: 'imaging', category: 'Cardiac', rationale: 'Evaluate for LVH and arrhythmias', priority: 'routine' },
  ],
  'chest pain': [
    { id: 'cp-troponin', name: 'Troponin I/T', type: 'lab', category: 'Cardiac', rationale: 'Rule out acute MI', priority: 'stat' },
    { id: 'cp-ekg', name: 'ECG/EKG', type: 'imaging', category: 'Cardiac', rationale: 'Evaluate for ischemic changes', priority: 'stat' },
    { id: 'cp-cbc', name: 'CBC with Differential', type: 'lab', category: 'Hematology', rationale: 'Baseline assessment', priority: 'urgent' },
    { id: 'cp-cmp', name: 'Comprehensive Metabolic Panel', type: 'lab', category: 'Chemistry', rationale: 'Electrolyte and renal assessment', priority: 'urgent' },
    { id: 'cp-cxr', name: 'Chest X-Ray', type: 'imaging', category: 'Radiology', rationale: 'Evaluate for pulmonary causes', priority: 'urgent' },
    { id: 'cp-dimer', name: 'D-Dimer', type: 'lab', category: 'Coagulation', rationale: 'Rule out PE if clinical suspicion', priority: 'urgent' },
  ],
  'shortness of breath': [
    { id: 'sob-cbc', name: 'CBC with Differential', type: 'lab', category: 'Hematology', rationale: 'Evaluate for anemia or infection', priority: 'urgent' },
    { id: 'sob-bnp', name: 'BNP or NT-proBNP', type: 'lab', category: 'Cardiac', rationale: 'Evaluate for heart failure', priority: 'urgent' },
    { id: 'sob-cxr', name: 'Chest X-Ray', type: 'imaging', category: 'Radiology', rationale: 'Evaluate pulmonary and cardiac causes', priority: 'urgent' },
    { id: 'sob-abg', name: 'Arterial Blood Gas', type: 'lab', category: 'Respiratory', rationale: 'Assess oxygenation if severe', priority: 'urgent' },
  ],
  'fatigue': [
    { id: 'fat-cbc', name: 'CBC with Differential', type: 'lab', category: 'Hematology', rationale: 'Screen for anemia', priority: 'routine' },
    { id: 'fat-tsh', name: 'TSH', type: 'lab', category: 'Endocrine', rationale: 'Screen for thyroid dysfunction', priority: 'routine' },
    { id: 'fat-cmp', name: 'Comprehensive Metabolic Panel', type: 'lab', category: 'Chemistry', rationale: 'Assess metabolic status', priority: 'routine' },
    { id: 'fat-b12', name: 'Vitamin B12 Level', type: 'lab', category: 'Hematology', rationale: 'Screen for B12 deficiency', priority: 'routine' },
    { id: 'fat-iron', name: 'Iron Panel', type: 'lab', category: 'Hematology', rationale: 'Evaluate iron stores', priority: 'routine' },
  ],
  'annual wellness': [
    { id: 'aw-cbc', name: 'CBC with Differential', type: 'lab', category: 'Hematology', rationale: 'Routine screening', priority: 'routine' },
    { id: 'aw-cmp', name: 'Comprehensive Metabolic Panel', type: 'lab', category: 'Chemistry', rationale: 'Metabolic screening', priority: 'routine' },
    { id: 'aw-lipid', name: 'Lipid Panel', type: 'lab', category: 'Cardiovascular', rationale: 'Cardiovascular risk screening', priority: 'routine' },
    { id: 'aw-tsh', name: 'TSH', type: 'lab', category: 'Endocrine', rationale: 'Thyroid screening', priority: 'routine' },
    { id: 'aw-ua', name: 'Urinalysis', type: 'lab', category: 'Renal', rationale: 'Routine screening', priority: 'routine' },
  ],
};

export function OrderSuggestionsWidget({ diagnoses = [], patientAge, patientGender, onOrderSelected }: OrderSuggestionsWidgetProps) {
  const { toast } = useToast();
  const [suggestions, setSuggestions] = useState<OrderSuggestion[]>([]);
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set());

  useEffect(() => {
    generateSuggestions();
  }, [diagnoses, patientAge, patientGender]);

  const generateSuggestions = () => {
    const allSuggestions: OrderSuggestion[] = [];
    const addedIds = new Set<string>();

    // Add suggestions based on diagnoses
    diagnoses.forEach(dx => {
      const dxLower = dx.toLowerCase();
      Object.entries(orderSuggestionsByCondition).forEach(([condition, orders]) => {
        if (dxLower.includes(condition) || condition.includes(dxLower)) {
          orders.forEach(order => {
            if (!addedIds.has(order.id)) {
              allSuggestions.push(order);
              addedIds.add(order.id);
            }
          });
        }
      });
    });

    // Add age-based screening
    if (patientAge && patientAge >= 50 && patientGender?.toLowerCase() === 'female') {
      if (!addedIds.has('screen-mammo')) {
        allSuggestions.push({
          id: 'screen-mammo',
          name: 'Mammogram',
          type: 'imaging',
          category: 'Screening',
          rationale: 'Breast cancer screening for women 50+',
          priority: 'routine',
        });
      }
    }

    if (patientAge && patientAge >= 50) {
      if (!addedIds.has('screen-colon')) {
        allSuggestions.push({
          id: 'screen-colon',
          name: 'Colonoscopy Referral',
          type: 'referral',
          category: 'Screening',
          rationale: 'Colorectal cancer screening for adults 50+',
          priority: 'routine',
        });
      }
    }

    // If no specific suggestions, show annual wellness orders
    if (allSuggestions.length === 0) {
      orderSuggestionsByCondition['annual wellness'].forEach(order => {
        allSuggestions.push(order);
      });
    }

    setSuggestions(allSuggestions);
  };

  const toggleOrder = (orderId: string) => {
    const newSelected = new Set(selectedOrders);
    if (newSelected.has(orderId)) {
      newSelected.delete(orderId);
    } else {
      newSelected.add(orderId);
    }
    setSelectedOrders(newSelected);
  };

  const handleCreateOrders = () => {
    const ordersToCreate = suggestions.filter(s => selectedOrders.has(s.id));
    onOrderSelected?.(ordersToCreate);
    toast({
      title: 'Orders Created',
      description: `${ordersToCreate.length} order(s) have been added to the queue.`,
    });
    setSelectedOrders(new Set());
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'lab': return Beaker;
      case 'imaging': return Image;
      case 'referral': return FileText;
      default: return ClipboardList;
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'stat': return 'bg-destructive text-destructive-foreground';
      case 'urgent': return 'bg-warning text-primary-foreground';
      case 'routine': return 'bg-muted text-muted-foreground';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const groupedSuggestions = suggestions.reduce((acc, suggestion) => {
    if (!acc[suggestion.type]) acc[suggestion.type] = [];
    acc[suggestion.type].push(suggestion);
    return acc;
  }, {} as Record<string, OrderSuggestion[]>);

  return (
    <Card className="border border-border shadow-card">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-lg">
            <ClipboardList className="w-5 h-5 text-primary" />
            Smart Order Suggestions
          </div>
          <Badge variant="outline" className="text-xs">
            <Sparkles className="w-3 h-3 mr-1" />
            AI-Powered
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {suggestions.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">
            Add diagnoses or conditions to see order suggestions.
          </p>
        ) : (
          <>
            {Object.entries(groupedSuggestions).map(([type, orders]) => {
              const TypeIcon = getTypeIcon(type);
              return (
                <div key={type} className="space-y-2">
                  <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2 capitalize">
                    <TypeIcon className="w-4 h-4" />
                    {type === 'lab' ? 'Laboratory' : type === 'imaging' ? 'Imaging Studies' : 'Referrals'}
                  </h4>
                  <div className="space-y-2">
                    {orders.map(order => (
                      <div
                        key={order.id}
                        className={cn(
                          "flex items-start gap-3 p-3 rounded-lg border transition-colors cursor-pointer",
                          selectedOrders.has(order.id) 
                            ? "bg-primary/5 border-primary" 
                            : "bg-card border-border hover:bg-accent/50"
                        )}
                        onClick={() => toggleOrder(order.id)}
                      >
                        <Checkbox
                          checked={selectedOrders.has(order.id)}
                          onCheckedChange={() => toggleOrder(order.id)}
                          className="mt-0.5"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm text-foreground">{order.name}</span>
                            <Badge className={cn("text-xs", getPriorityColor(order.priority))}>
                              {order.priority}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{order.rationale}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {selectedOrders.size > 0 && (
              <Button onClick={handleCreateOrders} className="w-full" variant="medical">
                <Plus className="w-4 h-4 mr-2" />
                Create {selectedOrders.size} Order{selectedOrders.size > 1 ? 's' : ''}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
