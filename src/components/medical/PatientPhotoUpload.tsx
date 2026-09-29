import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Camera, Upload, X, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";

interface PatientPhotoUploadProps {
  patientId?: string;
  /**
   * What `patients.photo_url` holds. Against the standalone API server that is
   * a storage key (`<physicianId>/<uuid>.<ext>`), not a URL — see the comment
   * on the resolver below for why there is no URL to store.
   */
  currentPhotoUrl?: string | null;
  patientName: string;
  /** Receives the storage key of the uploaded photo, or null when cleared. */
  onPhotoChange: (url: string | null) => void;
  /**
   * The photo the chart has saved. When `currentPhotoUrl` differs the change is
   * only in the form, and the component says so until the chart is saved.
   */
  savedPhotoUrl?: string | null;
  disabled?: boolean;
}

/**
 * Rows written before the migration hold a full Supabase public URL rather than
 * a key. Those are passed through to the <img> untouched: asking the server to
 * sign one would fail (it is not a key this physician owns, and it is not a key
 * at all), while the URL itself still loads from the old public bucket.
 */
function isAlreadyLoadable(value: string): boolean {
  return /^(https?:|blob:|data:)/.test(value);
}

export function PatientPhotoUpload({
  patientId,
  currentPhotoUrl,
  patientName,
  onPhotoChange,
  savedPhotoUrl,
  disabled = false,
}: PatientPhotoUploadProps) {
  const { toast } = useToast();
  const ui = useUiTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  // The file chosen in this session, kept so the avatar can show it straight
  // away instead of waiting on the upload and then on a signing round trip.
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const localPreviewUrl = useMemo(
    () => (pendingFile ? URL.createObjectURL(pendingFile) : null),
    [pendingFile],
  );
  useEffect(() => {
    if (!localPreviewUrl) return;
    return () => URL.revokeObjectURL(localPreviewUrl);
  }, [localPreviewUrl]);

  // The stored photo, resolved to something an <img> can actually load.
  const [storedPhotoUrl, setStoredPhotoUrl] = useState<string | null>(null);

  /**
   * Turns the stored value into a loadable URL.
   *
   * There is no public URL to fall back on: the API server keeps its bucket
   * private and issues a presigned GET per read, so a patient photograph is
   * only ever reachable through a URL minted for this signed-in physician,
   * seconds ago. That is why this is an effect and not an expression — the same
   * reason the adapter has no getPublicUrl() to call.
   *
   * The signed URL lives for URL_TTL_SECONDS (300, in
   * server/src/storage/routes.ts). The browser fetches the image immediately,
   * well inside that window, and then holds the decoded image, so a patient
   * chart left open all afternoon keeps showing the photo. What the expiry does
   * rule out is treating this URL as durable: it must not be persisted, shared
   * or handed to another tab, and if the image element is ever re-created after
   * the cache has dropped it the request will 403 until this effect re-runs
   * (which it does on mount and whenever the stored key changes).
   */
  useEffect(() => {
    if (!currentPhotoUrl) {
      setStoredPhotoUrl(null);
      return;
    }
    if (isAlreadyLoadable(currentPhotoUrl)) {
      setStoredPhotoUrl(currentPhotoUrl);
      return;
    }

    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.storage
        .from("patient-photos")
        .createSignedUrl(currentPhotoUrl);
      if (cancelled) return;
      if (error || !data?.signedUrl) {
        // A photo filed by a different physician signs as a 403, because the
        // server checks that the key's first segment is the caller's own id.
        // Falling back to the initials is the honest outcome; a broken image
        // icon would read as a bug in this component.
        console.error("could not sign patient photo url", error);
        setStoredPhotoUrl(null);
        return;
      }
      setStoredPhotoUrl(data.signedUrl);
    })();

    return () => {
      cancelled = true;
    };
  }, [currentPhotoUrl]);

  const previewUrl = localPreviewUrl ?? storedPhotoUrl;
  // Whether a photo is set, which is not the same as having a URL for it: the
  // Remove button has to stay reachable even when signing failed.
  const hasPhoto = Boolean(pendingFile || currentPhotoUrl);

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith("image/")) {
      toast({
        title: ui("Invalid File"),
        description: ui("Please select an image file."),
        variant: "destructive",
      });
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: ui("File Too Large"),
        description: ui("Please select an image under 5MB."),
        variant: "destructive",
      });
      return;
    }

    setUploading(true);

    try {
      // Show the chosen file straight away; the upload replaces nothing visible.
      setPendingFile(file);

      // Generate unique filename
      const fileExt = file.name.split(".").pop();
      const fileName = `${patientId || crypto.randomUUID()}-${Date.now()}.${fileExt}`;
      const filePath = `patient-photos/${fileName}`;

      const { data: uploaded, error: uploadError } = await supabase.storage
        .from("patient-photos")
        .upload(filePath, file, {
          cacheControl: "3600",
          upsert: true,
        });

      if (uploadError) throw uploadError;

      // What gets persisted is the storage key the server chose, not a URL.
      // The API server mints its own `<physicianId>/<uuid>.<ext>` key and the
      // path requested above is never where the object lands; more importantly,
      // the only URL that can read it back is a presigned one that expires in
      // minutes, so a URL in patients.photo_url would be a dead link by the
      // time anyone opened the chart again. The key is the durable thing, and
      // the resolver above signs it on each render.
      const storedPath = uploaded?.path ?? filePath;
      // No "uploaded" toast: the file is in storage but the chart does not
      // point at it until Save, and a success message here read as "done" to
      // clinicians who then left without saving. The hint below says so.
      onPhotoChange(storedPath);
    } catch (error) {
      console.error("Upload error:", error);
      // Drop the local preview so the avatar falls back to the stored photo.
      setPendingFile(null);
      toast({
        title: ui("Upload Failed"),
        description: ui("Failed to upload photo. Please try again."),
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleRemovePhoto = async () => {
    setPendingFile(null);
    onPhotoChange(null);
  };

  const unsaved = savedPhotoUrl !== undefined && (currentPhotoUrl ?? '') !== (savedPhotoUrl ?? '');

  return (
    <div className="flex items-center gap-4">
      <div className="relative">
        <Avatar className="w-20 h-20">
          <AvatarImage src={previewUrl || undefined} alt={patientName} />
          <AvatarFallback className="text-lg bg-primary/10 text-primary">
            {getInitials(patientName || "P")}
          </AvatarFallback>
        </Avatar>
        {uploading && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/80 rounded-full">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
          disabled={disabled || uploading}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled || uploading}
        >
          {hasPhoto ? (
            <>
              <Camera className="w-4 h-4 mr-2" />
              {ui("Change Photo")}
            </>
          ) : (
            <>
              <Upload className="w-4 h-4 mr-2" />
              {ui("Upload Photo")}
            </>
          )}
        </Button>
        {hasPhoto && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleRemovePhoto}
            disabled={disabled || uploading}
            className="text-destructive hover:text-destructive"
          >
            <X className="w-4 h-4 mr-2" />
            {ui("Remove")}
          </Button>
        )}
        {unsaved && (
          <p role="status" className="text-xs text-muted-foreground">
            {ui("Save the chart to keep this photo change.")}
          </p>
        )}
      </div>
    </div>
  );
}
