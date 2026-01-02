import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Search, Upload, FileText, Image, File, Trash2, ExternalLink, FolderOpen, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { PatientDocument, Patient } from "@/types/medical";
import { format } from "date-fns";
import { toast } from "sonner";

interface DocumentsViewProps {
  patients: Patient[];
}

export function DocumentsView({ patients }: DocumentsViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [documents, setDocuments] = useState<PatientDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadData, setUploadData] = useState({
    patientId: "",
    patientName: "",
    category: "general" as PatientDocument['category'],
    description: "",
    file: null as File | null,
  });

  useEffect(() => {
    if (user) fetchDocuments();
  }, [user]);

  const fetchDocuments = async () => {
    if (!user) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('patient_documents')
      .select('*')
      .eq('physician_id', user.id)
      .order('uploaded_at', { ascending: false });

    if (error) {
      console.error('Error fetching documents:', error);
    } else if (data) {
      setDocuments(data.map(d => ({
        id: d.id,
        patientId: d.patient_id || undefined,
        patientName: d.patient_name,
        fileName: d.file_name,
        filePath: d.file_path,
        fileType: d.file_type,
        fileSize: d.file_size,
        category: d.category as PatientDocument['category'],
        description: d.description || undefined,
        uploadedAt: new Date(d.uploaded_at),
      })));
    }
    setLoading(false);
  };

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setUploadData(prev => ({
        ...prev,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      }));
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        toast.error("File size must be under 10MB");
        return;
      }
      setUploadData(prev => ({ ...prev, file }));
    }
  };

  const handleUpload = async () => {
    if (!user || !uploadData.file || !uploadData.patientName) {
      toast.error("Please select a file and enter patient name");
      return;
    }

    setUploading(true);
    try {
      const fileExt = uploadData.file.name.split('.').pop();
      const filePath = `${user.id}/${uploadData.patientId || 'unlinked'}/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('patient-documents')
        .upload(filePath, uploadData.file);

      if (uploadError) throw uploadError;

      const { data: docData, error: dbError } = await supabase.from('patient_documents').insert({
        physician_id: user.id,
        patient_id: uploadData.patientId || null,
        patient_name: uploadData.patientName,
        file_name: uploadData.file.name,
        file_path: filePath,
        file_type: uploadData.file.type,
        file_size: uploadData.file.size,
        category: uploadData.category,
        description: uploadData.description || null,
      }).select().single();

      if (dbError) throw dbError;

      await logAction({
        action: 'create',
        tableName: 'patient_documents',
        recordId: docData?.id,
        patientId: uploadData.patientId || undefined,
        patientName: uploadData.patientName,
        newValues: { fileName: uploadData.file.name, category: uploadData.category },
      });

      toast.success("Document uploaded successfully");
      setUploadModalOpen(false);
      setUploadData({
        patientId: "",
        patientName: "",
        category: "general",
        description: "",
        file: null,
      });
      fetchDocuments();
    } catch (error) {
      console.error('Upload error:', error);
      toast.error("Failed to upload document");
    } finally {
      setUploading(false);
    }
  };

  const handleView = async (doc: PatientDocument) => {
    const { data } = await supabase.storage
      .from('patient-documents')
      .createSignedUrl(doc.filePath, 3600);

    if (data?.signedUrl) {
      window.open(data.signedUrl, '_blank');
    } else {
      toast.error("Failed to get document URL");
    }
  };

  const handleDelete = async (doc: PatientDocument) => {
    const { error: storageError } = await supabase.storage
      .from('patient-documents')
      .remove([doc.filePath]);

    if (storageError) {
      console.error('Storage delete error:', storageError);
    }

    const { error: dbError } = await supabase
      .from('patient_documents')
      .delete()
      .eq('id', doc.id);

    if (dbError) {
      toast.error("Failed to delete document");
    } else {
      await logAction({
        action: 'delete',
        tableName: 'patient_documents',
        recordId: doc.id,
        patientId: doc.patientId,
        patientName: doc.patientName,
      });
      toast.success("Document deleted");
      fetchDocuments();
    }
  };

  const getFileIcon = (fileType: string) => {
    if (fileType.startsWith('image/')) return <Image className="w-5 h-5 text-blue-500" />;
    if (fileType === 'application/pdf') return <FileText className="w-5 h-5 text-red-500" />;
    return <File className="w-5 h-5 text-muted-foreground" />;
  };

  const getCategoryLabel = (category: PatientDocument['category']) => {
    const labels: Record<PatientDocument['category'], string> = {
      'lab-report': 'Lab Report',
      'imaging': 'Imaging',
      'referral': 'Referral',
      'consent': 'Consent Form',
      'insurance': 'Insurance',
      'general': 'General',
    };
    return labels[category];
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const filteredDocuments = documents.filter(doc => {
    const matchesSearch = doc.fileName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      doc.patientName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === 'all' || doc.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Documents</h1>
          <p className="text-muted-foreground">{documents.length} documents stored</p>
        </div>
        <Button variant="medical" onClick={() => setUploadModalOpen(true)}>
          <Upload className="w-4 h-4 mr-2" />
          Upload Document
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search documents..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-[160px]">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            <SelectItem value="lab-report">Lab Report</SelectItem>
            <SelectItem value="imaging">Imaging</SelectItem>
            <SelectItem value="referral">Referral</SelectItem>
            <SelectItem value="consent">Consent Form</SelectItem>
            <SelectItem value="insurance">Insurance</SelectItem>
            <SelectItem value="general">General</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Document List */}
      <div className="flex-1 overflow-y-auto space-y-2">
        {loading ? (
          <div className="text-center py-12 text-muted-foreground">Loading documents...</div>
        ) : filteredDocuments.length === 0 ? (
          <div className="text-center py-12">
            <FolderOpen className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground mb-4">No documents found</p>
            <Button variant="outline" onClick={() => setUploadModalOpen(true)}>
              <Upload className="w-4 h-4 mr-2" />
              Upload your first document
            </Button>
          </div>
        ) : (
          filteredDocuments.map((doc) => (
            <Card key={doc.id} className="p-4">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center">
                  {getFileIcon(doc.fileType)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h3 className="font-medium text-foreground truncate">{doc.fileName}</h3>
                    <Badge variant="outline" className="text-xs">
                      {getCategoryLabel(doc.category)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <User className="w-3 h-3" />
                      {doc.patientName}
                    </span>
                    <span>{formatFileSize(doc.fileSize)}</span>
                    <span>{format(doc.uploadedAt, 'MMM d, yyyy')}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="icon" onClick={() => handleView(doc)}>
                    <ExternalLink className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDelete(doc)}
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </Card>
          ))
        )}
      </div>

      {/* Upload Modal */}
      <Dialog open={uploadModalOpen} onOpenChange={setUploadModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Upload Document</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Patient</Label>
              <Select value={uploadData.patientId} onValueChange={handlePatientSelect}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose patient..." />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((patient) => (
                    <SelectItem key={patient.id} value={patient.id}>
                      {patient.firstName} {patient.lastName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Or Enter Patient Name *</Label>
              <Input
                placeholder="Patient name"
                value={uploadData.patientName}
                onChange={(e) => setUploadData(prev => ({ ...prev, patientName: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <Select
                value={uploadData.category}
                onValueChange={(v: PatientDocument['category']) => setUploadData(prev => ({ ...prev, category: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">General</SelectItem>
                  <SelectItem value="lab-report">Lab Report</SelectItem>
                  <SelectItem value="imaging">Imaging</SelectItem>
                  <SelectItem value="referral">Referral</SelectItem>
                  <SelectItem value="consent">Consent Form</SelectItem>
                  <SelectItem value="insurance">Insurance</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                placeholder="Optional description..."
                value={uploadData.description}
                onChange={(e) => setUploadData(prev => ({ ...prev, description: e.target.value }))}
                rows={2}
              />
            </div>
            <div className="space-y-2">
              <Label>File *</Label>
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-border rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors"
              >
                {uploadData.file ? (
                  <div className="flex items-center justify-center gap-2">
                    <FileText className="w-5 h-5 text-primary" />
                    <span className="text-sm">{uploadData.file.name}</span>
                  </div>
                ) : (
                  <>
                    <Upload className="w-8 h-8 mx-auto text-muted-foreground mb-2" />
                    <p className="text-sm text-muted-foreground">Click to select a file</p>
                    <p className="text-xs text-muted-foreground mt-1">PDF, images, or documents (max 10MB)</p>
                  </>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.gif"
                onChange={handleFileChange}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="medical" onClick={handleUpload} disabled={uploading}>
              {uploading ? "Uploading..." : "Upload"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
