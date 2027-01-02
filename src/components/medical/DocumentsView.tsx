import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Search, Upload, FileText, Image, File, Trash2, ExternalLink, FolderOpen, User, X, CheckCircle, AlertCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { PatientDocument, Patient } from "@/types/medical";
import { format } from "date-fns";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { TableSkeleton } from "@/components/TableSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { DocumentTextReviewDialog } from './DocumentTextReviewDialog';
import { DocumentIntakeWorkspace } from './DocumentIntakeWorkspace';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface DocumentsViewProps {
  patients: Patient[];
}

interface FileUploadItem {
  id: string;
  file: File;
  progress: number;
  status: 'pending' | 'uploading' | 'success' | 'error';
  error?: string;
}

export function DocumentsView({ patients }: DocumentsViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [documents, setDocuments] = useState<PatientDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewDocument, setReviewDocument] = useState<PatientDocument | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadData, setUploadData] = useState({
    patientId: "",
    patientName: "",
    category: "general" as PatientDocument['category'],
    description: "",
  });

  const [fileQueue, setFileQueue] = useState<FileUploadItem[]>([]);

  useEffect(() => {
    if (user) fetchDocuments();
  }, [user]);

  const fetchDocuments = async () => {
    if (!user) return;
    setLoading(true);
    const { data, error } = await api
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

  const addFilesToQueue = useCallback((files: FileList | File[]) => {
    const fileArray = Array.from(files);
    const validFiles = fileArray.filter(file => {
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`${file.name} exceeds 10MB limit`);
        return false;
      }
      return true;
    }).slice(0, 10 - fileQueue.length); // Limit to 10 files

    if (validFiles.length === 0) return;

    const newItems: FileUploadItem[] = validFiles.map(file => ({
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      file,
      progress: 0,
      status: 'pending',
    }));

    setFileQueue(prev => [...prev, ...newItems]);
  }, [fileQueue.length]);

  const removeFromQueue = (id: string) => {
    setFileQueue(prev => prev.filter(item => item.id !== id));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      addFilesToQueue(e.target.files);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files) {
      addFilesToQueue(e.dataTransfer.files);
    }
  };

  const uploadSingleFile = async (item: FileUploadItem): Promise<boolean> => {
    if (!user) return false;

    const fileExt = item.file.name.split('.').pop();
    const filePath = `${user.id}/${uploadData.patientId || 'unlinked'}/${Date.now()}-${item.id}.${fileExt}`;

    setFileQueue(prev => prev.map(f => 
      f.id === item.id ? { ...f, status: 'uploading', progress: 10 } : f
    ));

    try {
      // Upload to storage
      const { data: uploaded, error: uploadError } = await api.storage
        .from('patient-documents')
        .upload(filePath, item.file);

      if (uploadError) throw uploadError;

      // The requested path is not necessarily where the object landed. Against
      // the standalone API server, /storage/upload-url mints its own key
      // (<userId>/<uuid>.<ext>) and returns it; storing the path we asked for
      // instead left every row pointing at an object that was never there, so
      // viewing and deleting a document both failed on that backend. api
      // Storage echoes the requested path, so this is a no-op there.
      const storedPath = uploaded?.path ?? filePath;

      setFileQueue(prev => prev.map(f =>
        f.id === item.id ? { ...f, progress: 60 } : f
      ));

      // Save to database
      const { data: docData, error: dbError } = await api.from('patient_documents').insert({
        physician_id: user.id,
        patient_id: uploadData.patientId || null,
        patient_name: uploadData.patientName,
        file_name: item.file.name,
        file_path: storedPath,
        file_type: item.file.type,
        file_size: item.file.size,
        category: uploadData.category,
        description: uploadData.description || null,
      }).select().single();

      if (dbError) throw dbError;

      setFileQueue(prev => prev.map(f => 
        f.id === item.id ? { ...f, progress: 100, status: 'success' } : f
      ));

      await logAction({
        action: 'create',
        tableName: 'patient_documents',
        recordId: docData?.id,
        patientId: uploadData.patientId || undefined,
        patientName: uploadData.patientName,
        newValues: { fileName: item.file.name, category: uploadData.category },
      });

      return true;
    } catch (error) {
      console.error('Upload error:', error);
      setFileQueue(prev => prev.map(f => 
        f.id === item.id ? { ...f, status: 'error', error: 'Upload failed' } : f
      ));
      return false;
    }
  };

  const handleBulkUpload = async () => {
    if (!user || fileQueue.length === 0 || !uploadData.patientName) {
      toast.error(ui("Please add files and enter patient name"));
      return;
    }

    setUploading(true);
    let successCount = 0;
    let failCount = 0;

    for (const item of fileQueue) {
      if (item.status === 'success') {
        successCount++;
        continue;
      }
      const success = await uploadSingleFile(item);
      if (success) successCount++;
      else failCount++;
    }

    setUploading(false);
    
    if (failCount === 0) {
      toast.success(ui('Uploaded {count} file(s) successfully', { count: successCount }));
      setUploadModalOpen(false);
      setFileQueue([]);
      setUploadData({
        patientId: "",
        patientName: "",
        category: "general",
        description: "",
      });
      fetchDocuments();
    } else {
      toast.error(ui('{failed} of {total} files failed to upload', { failed: failCount, total: successCount + failCount }));
    }
  };

  const handleView = async (doc: PatientDocument) => {
    const { data } = await api.storage
      .from('patient-documents')
      .createSignedUrl(doc.filePath, 3600);

    if (data?.signedUrl) {
      window.open(data.signedUrl, '_blank');
    } else {
      toast.error(ui("Failed to get document URL"));
    }
  };

  const handleDelete = async (doc: PatientDocument) => {
    const { error: storageError } = await api.storage
      .from('patient-documents')
      .remove([doc.filePath]);

    if (storageError) {
      console.error('Storage delete error:', storageError);
    }

    const { error: dbError } = await api
      .from('patient_documents')
      .delete()
      .eq('id', doc.id);

    if (dbError) {
      toast.error(ui("Failed to delete document"));
    } else {
      await logAction({
        action: 'delete',
        tableName: 'patient_documents',
        recordId: doc.id,
        patientId: doc.patientId,
        patientName: doc.patientName,
      });
      toast.success(ui("Document deleted"));
      fetchDocuments();
    }
  };

  const getFileIcon = (fileType: string) => {
    if (fileType.startsWith('image/')) return <Image className="w-5 h-5 text-info" />;
    if (fileType === 'application/pdf') return <FileText className="w-5 h-5 text-destructive" />;
    return <File className="w-5 h-5 text-muted-foreground" />;
  };

  const getCategoryLabel = (category: PatientDocument['category']) => {
    switch (category) {
      case 'lab-report': return ui('Lab Report');
      case 'imaging': return ui('Imaging');
      case 'referral': return ui('Referral');
      case 'consent': return ui('Consent Form');
      case 'insurance': return ui('Insurance');
      case 'general': return ui('General');
      default: return category;
    }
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
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{ui("Documents")}</h1>
          <p className="text-muted-foreground">{ui('{count} documents stored', { count: documents.length })}</p>
        </div>
        <Button variant="medical" onClick={() => setUploadModalOpen(true)}>
          <Upload className="w-4 h-4 mr-2" />
          {ui("Upload Documents")}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder={ui("Search documents...")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-[160px]">
            <SelectValue placeholder={ui("Category")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{ui("All Categories")}</SelectItem>
            <SelectItem value="lab-report">{ui("Lab Report")}</SelectItem>
            <SelectItem value="imaging">{ui("Imaging")}</SelectItem>
            <SelectItem value="referral">{ui("Referral")}</SelectItem>
            <SelectItem value="consent">{ui("Consent Form")}</SelectItem>
            <SelectItem value="insurance">{ui("Insurance")}</SelectItem>
            <SelectItem value="general">{ui("General")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Document List */}
      <div className="flex-1 overflow-y-auto space-y-2">
        <DocumentIntakeWorkspace />
        {loading ? (
          <TableSkeleton rows={5} />
        ) : filteredDocuments.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title={ui("No documents")}
            description={ui("Upload lab reports, imaging, referrals, consents, or insurance docs.")}
            action={
              <Button variant="outline" onClick={() => setUploadModalOpen(true)}>
                <Upload className="w-4 h-4 mr-2" /> {ui("Upload document")}
              </Button>
            }
          />
        ) : (
          filteredDocuments.map((doc) => (
            <Card key={doc.id} className="p-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-10 h-10 shrink-0 rounded-lg bg-muted flex items-center justify-center">
                  {getFileIcon(doc.fileType)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h3 className="font-medium text-foreground truncate">{doc.fileName}</h3>
                    <Badge variant="outline" className="text-xs">
                      {getCategoryLabel(doc.category)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <User className="w-3 h-3" />
                      {doc.patientName}
                    </span>
                    <span>{formatFileSize(doc.fileSize)}</span>
                    <span>{format(doc.uploadedAt, 'MMM d, yyyy')}</span>
                  </div>
                </div>
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  {doc.patientId && <Button variant="outline" size="sm" onClick={() => setReviewDocument(doc)}>{ui('Review document text')}</Button>}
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

      {reviewDocument?.patientId && <DocumentTextReviewDialog key={`${reviewDocument.patientId}:${reviewDocument.id}`}
        patientId={reviewDocument.patientId} documentId={reviewDocument.id} fileName={reviewDocument.fileName}
        filePath={reviewDocument.filePath} onClose={() => setReviewDocument(null)} />}
      {/* Bulk Upload Modal */}
      <Dialog open={uploadModalOpen} onOpenChange={setUploadModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ui("Upload Documents")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {/* Drag and Drop Zone */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-all duration-200",
                isDragOver 
                  ? "border-primary bg-primary/5" 
                  : "border-border hover:border-primary/50"
              )}
            >
              <Upload className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
              <p className="text-sm font-medium text-foreground mb-1">
                {ui("Drag & drop files here, or click to browse")}
              </p>
              <p className="text-xs text-muted-foreground">
                {ui("PDF, images, or documents (max 10MB each, up to 10 files)")}
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.gif"
              onChange={handleFileChange}
              multiple
            />

            {/* File Queue */}
            {fileQueue.length > 0 && (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                <Label>{ui("Files to upload ({count})", { count: fileQueue.length })}</Label>
                {fileQueue.map((item) => (
                  <div key={item.id} className="flex items-center gap-3 p-2 bg-muted/50 rounded-lg">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm truncate">{item.file.name}</p>
                      {item.status === 'uploading' && (
                        <Progress value={item.progress} className="h-1 mt-1" />
                      )}
                    </div>
                    {item.status === 'success' && (
                      <CheckCircle className="w-4 h-4 text-success" />
                    )}
                    {item.status === 'error' && (
                      <AlertCircle className="w-4 h-4 text-destructive" />
                    )}
                    {item.status === 'pending' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        onClick={() => removeFromQueue(item.id)}
                      >
                        <X className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <Label>{ui("Select Patient")}</Label>
              <Select value={uploadData.patientId} onValueChange={handlePatientSelect}>
                <SelectTrigger>
                  <SelectValue placeholder={ui("Choose patient...")} />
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
              <Label>{ui("Or Enter Patient Name *")}</Label>
              <Input
                placeholder={ui("Patient name")}
                value={uploadData.patientName}
                onChange={(e) => setUploadData(prev => ({ ...prev, patientName: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>{ui("Category (applies to all files)")}</Label>
              <Select
                value={uploadData.category}
                onValueChange={(v: PatientDocument['category']) => setUploadData(prev => ({ ...prev, category: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">{ui("General")}</SelectItem>
                  <SelectItem value="lab-report">{ui("Lab Report")}</SelectItem>
                  <SelectItem value="imaging">{ui("Imaging")}</SelectItem>
                  <SelectItem value="referral">{ui("Referral")}</SelectItem>
                  <SelectItem value="consent">{ui("Consent Form")}</SelectItem>
                  <SelectItem value="insurance">{ui("Insurance")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{ui("Description")}</Label>
              <Textarea
                placeholder={ui("Optional description for all files...")}
                value={uploadData.description}
                onChange={(e) => setUploadData(prev => ({ ...prev, description: e.target.value }))}
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setUploadModalOpen(false); setFileQueue([]); }}>
              {ui("Cancel")}
            </Button>
            <Button 
              variant="medical" 
              onClick={handleBulkUpload} 
              disabled={uploading || fileQueue.length === 0}
            >
              {uploading
                ? ui("Uploading...")
                : ui(fileQueue.length === 1 ? "Upload {count} file" : "Upload {count} files", { count: fileQueue.length })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
