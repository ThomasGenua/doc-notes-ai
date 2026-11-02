import { Router, type Express } from 'express';
import { authenticate } from '../middleware.js';
import { ownsKey } from './ownsKey.js';
import { randomUUID } from 'node:crypto';
import { S3Client, DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { withActor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from './config.js';

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const URL_TTL_SECONDS = 300;

/**
 * What may be signed for upload, and how large.
 *
 * A presigned PUT is a write into the clinical bucket that S3 authorises
 * without asking this server again, so whatever the signature permits IS the
 * limit. It permitted any content type at any size: a session token bought an
 * unbounded write, and the bucket holding patient documents is a poor place to
 * be unbounded — in storage cost, and in what can be parked there and later
 * handed out by a presigned GET.
 *
 * The list is the union of what the app actually uploads, not a guess: the
 * accept attributes on the two file pickers (DocumentsView takes pdf/doc/docx/
 * jpg/png/gif, PatientPhotoUpload and the OCR import take image/*), and the
 * two audio call sites, which both declare audio/wav because the recorder
 * encodes WAV in memory.
 *
 * Audio gets its own ceiling because a whole encounter goes up in one PUT
 * (VoiceNoteGenerator.uploadAudio) and the recorder retains up to 45 MB
 * (useVoiceDictation.MAX_RETAINED_BYTES). The document ceiling sits above both
 * client-side checks — 10 MB for documents, 5 MB for photos — because this is
 * the backstop, not the message a clinician should be reading.
 */
const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
]);
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

// `endpoint` is unset in production, where this is AWS. Path-style addressing
// travels with it: S3 puts the bucket in the hostname, and a single-host test
// server cannot answer for `patient-documents.localhost`.
const endpoint = clinicalEndpoint();
const s3 = new S3Client(
  endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION },
);

/**
 * Replaces Supabase Storage. Objects are never proxied through this server —
 * it issues short-lived pre-signed URLs and the browser talks to S3 directly.
 *
 * The path convention from the Supabase bucket is preserved: the first segment
 * is the owning physician's id. Keeping it means existing rows in
 * patient_documents still resolve after the migration, and it gives a second,
 * structural check — a key that does not begin with the caller's id is refused
 * regardless of what the database says.
 *
 * The bucket must be private, in a Canadian region, and encrypted at rest. The
 * privacy policy commits to ca-central-1 for Canadian customer data.
 */
export function storageRoutes(app: Express): void {
  const router = Router();

  router.post('/storage/upload-url', authenticate, async (request, response) => {
    const { fileName, contentType, contentLength, patientId } = (request.body ?? {}) as {
      fileName?: string;
      contentType?: string;
      contentLength?: number;
      patientId?: string;
    };

    if (!fileName || !contentType) {
      return void response.status(400).json({ error: 'fileName and contentType are required' });
    }

    if (!ALLOWED_CONTENT_TYPES.has(contentType.toLowerCase())) {
      return void response
        .status(415)
        .json({ error: `Cannot upload ${contentType}; this bucket takes documents, images and encounter audio.` });
    }

    // Required, not optional: an unstated size means a signature with no size
    // in it, which is the unbounded write this is here to prevent.
    const max = contentType.toLowerCase().startsWith('audio/') ? MAX_AUDIO_BYTES : MAX_DOCUMENT_BYTES;
    if (!Number.isSafeInteger(contentLength) || (contentLength as number) <= 0) {
      return void response.status(400).json({ error: 'contentLength must be the size of the file in bytes' });
    }
    if ((contentLength as number) > max) {
      return void response
        .status(413)
        .json({ error: `File is larger than the ${Math.round(max / (1024 * 1024))} MB limit for this type.` });
    }

    // The physician must own the patient the document is being filed against.
    // Checked here rather than trusted from the client, because the object
    // store has no view of the clinical record.
    if (patientId) {
      const owns = await withActor(request.actor, async (tx) => {
        const { rows } = await tx.query(
          `SELECT 1 FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, request.actor.userId],
        );
        return rows.length > 0;
      });
      if (!owns) return void response.status(403).json({ error: 'Unknown patient' });
    }

    // Client-supplied names are never used as keys — they carry traversal
    // sequences, unicode confusables and, in this domain, patient names.
    const key = `${request.actor.userId}/${randomUUID()}${extensionOf(fileName)}`;

    // Encryption at rest for clinical objects, asked for at sign time. It is
    // named here rather than inline because the browser has to send it back:
    // SigV4 hoists most x-amz-* values into the query string but not this one,
    // so it lands in SignedHeaders and a PUT without it is
    // SignatureDoesNotMatch.
    const encryption = 'AES256';

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        ...clinicalObject(key),
        ContentType: contentType,
        // Signing the length is what makes the check above binding rather than
        // advisory: it lands in X-Amz-SignedHeaders (verified against the
        // presigner, alongside x-amz-server-side-encryption), so S3 refuses a
        // PUT whose Content-Length differs from the size that was declared
        // here. Without it a caller could declare a kilobyte and send a
        // gigabyte against the same signature.
        ContentLength: contentLength,
        ServerSideEncryption: encryption,
      }),
      { expiresIn: URL_TTL_SECONDS },
    );

    // The headers the client must send, returned rather than left for it to
    // guess. It guessed wrong: it sent Content-Type alone, every clinical
    // upload was refused, and nothing noticed because no test had ever put an
    // object through this route. Deriving them here means a future change to
    // what is signed cannot silently diverge from what is sent.
    //
    // Content-Length is signed but deliberately absent here: it is a forbidden
    // header name in browsers, so fetch sets it from the body itself and a
    // manual copy would be dropped. That is also why it needs no cooperation
    // to enforce — the browser reports the real size, and a real size that
    // disagrees with the signed one fails at S3.
    return void response.json({
      url,
      key,
      expiresIn: URL_TTL_SECONDS,
      headers: {
        'Content-Type': contentType,
        'x-amz-server-side-encryption': encryption,
      },
    });
  });

  router.post('/storage/download-url', authenticate, async (request, response) => {
    const { key } = (request.body ?? {}) as { key?: string };
    if (!key) return void response.status(400).json({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return void response.status(403).json({ error: 'Not your document' });
    }

    const withdrawn = await withActor(request.actor,async tx=>(await tx.query('SELECT id FROM public.document_filing_corrections WHERE physician_id=$1 AND file_path=$2',[request.actor.userId,key])).rowCount);
    if(withdrawn)return void response.status(403).json({error:'This chart copy was withdrawn. Use the correction history; do not reuse the incorrect filing.'});
    const url = await getSignedUrl(s3, new GetObjectCommand(clinicalObject(key)), {
      expiresIn: URL_TTL_SECONDS,
    });

    return void response.json({ url, expiresIn: URL_TTL_SECONDS });
  });

  router.delete('/storage/object', authenticate, async (request, response) => {
    const { key } = (request.query ?? {}) as { key?: string };
    if (!key) return void response.status(400).json({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return void response.status(403).json({ error: 'Not your document' });
    }

    const managedAudio = await withActor(request.actor, async tx => (await tx.query(
      'SELECT id FROM public.recording_upload_reservations WHERE object_key=$1 AND physician_id=$2 LIMIT 1',
      [key, request.actor.userId],
    )).rowCount);
    if (managedAudio) return void response.status(409).json({ error: 'Close managed recording audio through the recording workflow.' });

    const retained = await withActor(request.actor,async tx=>{
      await tx.query("SET LOCAL app.document_correction_read='on'");
      return (await tx.query(`SELECT f.id FROM public.document_intake_filings f JOIN public.patient_documents d ON d.id=f.document_id WHERE d.file_path=$1 AND f.physician_id=$2
        UNION ALL SELECT id FROM public.document_intakes WHERE source_path=$1 AND physician_id=$2 LIMIT 1`,[key,request.actor.userId])).rowCount;
    });
    if(retained)return void response.status(409).json({error:'Retained intake originals and filed copies cannot be deleted through generic storage operations.'});
    await s3.send(new DeleteObjectCommand(clinicalObject(key)));
    response.status(204).end();
  });

  app.use(router);
}

function extensionOf(fileName: string): string {
  const match = /\.[a-zA-Z0-9]{1,10}$/.exec(fileName);
  return match ? match[0].toLowerCase() : '';
}
