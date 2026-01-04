import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TestTube, TrendingUp, TrendingDown, Minus, Search, Filter } from 'lucide-react';
import { format } from 'date-fns';

interface PatientPortalLabResultsProps {
  patientId: string;
}

interface LabResult {
  id: string;
  test_name: string;
  test_category: string;
  value: number | string;
  unit: string;
  reference_range: string;
  is_abnormal: boolean;
  test_date: string;
  notes: string | null;
}

export default function PatientPortalLabResults({ patientId }: PatientPortalLabResultsProps) {
  const [labResults, setLabResults] = useState<LabResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  useEffect(() => {
    fetchLabResults();
  }, [patientId]);

  const fetchLabResults = async () => {
    setLoading(true);
    const { data } = await supabase
      .from('lab_results')
      .select('*')
      .eq('patient_id', patientId)
      .order('test_date', { ascending: false });

    setLabResults(data || []);
    setLoading(false);
  };

  const categories = Array.from(new Set(labResults.map(l => l.test_category))).filter(Boolean);

  const filteredResults = labResults.filter(lab => {
    const matchesSearch = lab.test_name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === 'all' || lab.test_category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  // Group by test name for trend analysis
  const getTrendForTest = (testName: string) => {
    const testsOfType = labResults
      .filter(l => l.test_name === testName)
      .sort((a, b) => new Date(b.test_date).getTime() - new Date(a.test_date).getTime());
    
    if (testsOfType.length < 2) return null;
    
    const current = parseFloat(String(testsOfType[0].value));
    const previous = parseFloat(String(testsOfType[1].value));
    
    if (isNaN(current) || isNaN(previous)) return null;
    
    if (current > previous) return 'up';
    if (current < previous) return 'down';
    return 'stable';
  };

  return (
    <div className="space-y-6">
      {/* Search and Filter */}
      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search lab tests..."
            className="pl-10"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm"
        >
          <option value="all">All Categories</option>
          {categories.map(cat => (
            <option key={cat} value={cat}>{cat}</option>
          ))}
        </select>
      </div>

      {/* Results */}
      {loading ? (
        <div className="text-center py-8 text-muted-foreground">Loading lab results...</div>
      ) : filteredResults.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <TestTube className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No lab results found</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredResults.map((lab) => {
            const trend = getTrendForTest(lab.test_name);
            
            return (
              <Card key={lab.id} className={lab.is_abnormal ? 'border-destructive/50' : ''}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-medium">{lab.test_name}</h3>
                        {lab.is_abnormal && (
                          <Badge variant="destructive">Abnormal</Badge>
                        )}
                        {trend && (
                          <span className="text-muted-foreground">
                            {trend === 'up' && <TrendingUp className="w-4 h-4 text-amber-500" />}
                            {trend === 'down' && <TrendingDown className="w-4 h-4 text-blue-500" />}
                            {trend === 'stable' && <Minus className="w-4 h-4 text-green-500" />}
                          </span>
                        )}
                      </div>
                      <div className="text-2xl font-bold">
                        {lab.value} <span className="text-sm font-normal text-muted-foreground">{lab.unit}</span>
                      </div>
                      {lab.reference_range && (
                        <p className="text-sm text-muted-foreground mt-1">
                          Reference: {lab.reference_range}
                        </p>
                      )}
                      {lab.notes && (
                        <p className="text-sm text-muted-foreground mt-2 italic">{lab.notes}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <Badge variant="outline">{lab.test_category}</Badge>
                      <p className="text-sm text-muted-foreground mt-2">
                        {format(new Date(lab.test_date), 'MMM d, yyyy')}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
