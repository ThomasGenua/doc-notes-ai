import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";

export type AuditReviewStatus = "reviewed" | "flagged" | "needs_follow_up";

/**
 * Ids per review lookup. The audit screen loads up to 1000 events, and 1000
 * UUIDs in one `in.(...)` filter is ~39 kB of query string, which the API
 * rejects — with the log that full every review badge disappeared on reload
 * (e2e/office-screens.spec.ts runs at that scale).
 */
const REVIEW_BATCH = 100;

export interface AuditReview {
  id: string;
  auditLogId: string;
  reviewerId: string;
  status: AuditReviewStatus;
  note?: string | null;
  reviewedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const mapReview = (row: any): AuditReview => ({
  id: row.id,
  auditLogId: row.audit_log_id,
  reviewerId: row.reviewer_id,
  status: row.status,
  note: row.note,
  reviewedAt: new Date(row.reviewed_at),
  createdAt: new Date(row.created_at),
  updatedAt: new Date(row.updated_at),
});

export function useAuditReviews(auditLogIds: string[] = []) {
  const { user } = useAuth();
  const [reviews, setReviews] = useState<AuditReview[]>([]);
  const [loading, setLoading] = useState(false);

  const stableIds = useMemo(() => Array.from(new Set(auditLogIds)).sort(), [auditLogIds.join("|")]);

  const fetchReviews = useCallback(async () => {
    if (!user || stableIds.length === 0) {
      setReviews([]);
      return;
    }

    setLoading(true);
    const batches: string[][] = [];
    for (let i = 0; i < stableIds.length; i += REVIEW_BATCH) {
      batches.push(stableIds.slice(i, i + REVIEW_BATCH));
    }
    const responses = await Promise.all(
      batches.map((ids) =>
        api
          .from("audit_log_reviews")
          .select("*")
          .in("audit_log_id", ids)
          .eq("reviewer_id", user.id)
          .order("reviewed_at", { ascending: false }),
      ),
    );
    const failed = responses.find((response) => response.error);

    if (failed?.error) {
      console.error("Error fetching audit reviews:", failed.error);
      setReviews([]);
    } else {
      setReviews(responses.flatMap((response) => response.data || []).map(mapReview));
    }
    setLoading(false);
  }, [stableIds, user]);

  useEffect(() => {
    fetchReviews();
  }, [fetchReviews]);

  const reviewsByLogId = useMemo(() => {
    return reviews.reduce((acc, review) => {
      acc[review.auditLogId] = review;
      return acc;
    }, {} as Record<string, AuditReview>);
  }, [reviews]);

  const saveReview = useCallback(async (auditLogId: string, status: AuditReviewStatus, note?: string) => {
    if (!user) return { error: new Error("Not signed in") };

    const payload = {
      audit_log_id: auditLogId,
      reviewer_id: user.id,
      status,
      note: note?.trim() || null,
      reviewed_at: new Date().toISOString(),
    };

    const { data, error } = await api
      .from("audit_log_reviews")
      .upsert(payload, { onConflict: "audit_log_id,reviewer_id" })
      .select("*")
      .single();

    if (!error && data) {
      const mapped = mapReview(data);
      setReviews(prev => [mapped, ...prev.filter(review => review.auditLogId !== auditLogId)]);
    }

    return { error };
  }, [user]);

  const clearReview = useCallback(async (auditLogId: string) => {
    if (!user) return { error: new Error("Not signed in") };

    const { error } = await api
      .from("audit_log_reviews")
      .delete()
      .eq("audit_log_id", auditLogId)
      .eq("reviewer_id", user.id);

    if (!error) {
      setReviews(prev => prev.filter(review => review.auditLogId !== auditLogId));
    }

    return { error };
  }, [user]);

  return { reviews, reviewsByLogId, loading, fetchReviews, saveReview, clearReview };
}
