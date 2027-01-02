import {evidenceImpact} from './evidence-impact.js';
import {documentationQuality} from './documentation-quality.js';
import {chartCourse} from './chart-course.js';
import {postvisitAction} from './postvisit.js';
import {contactHistory, reviewDelivery} from './delivery-reviews.js';
import { RoutingRefusal } from '../../ai/us-routing.js';
import type { Express } from 'express';
import { z } from 'zod';
import { authenticate, limiter, requireRecordAccess, requireClinicalAccess } from '../../middleware.js';
import {auditRecovery} from '../../billing/audit-recovery.js';
import {accountAction} from '../../billing/visit-accounts.js';
import {programAction} from './programs.js';
import {clinicOutcomes} from './clinic-outcomes.js';
import {eligibilityBatch} from '../../billing/precheck.js';
import {ohipAction} from '../../billing/ohip-workflow.js';
import {billingBoard,recoveryAction} from '../../billing/visit-board.js';
import {continuity} from './continuity.js';
import {emrContext} from './emr-context.js';
import { connectedRateBucket } from './rate-policy.js';
import { config } from '../../config.js';
import { WorkflowError, id, parse } from './shared.js';
import { askChart, readSources, sourceCatalog, selection } from './sources.js';
import { withActor } from '../../db.js';
import { pdfAction } from './pdf-service.js';
import { medicationAction } from './medications.js';
import { resultAction } from './results.js';
import { intakeAction } from './intake.js';
import { pdfLibraryAction } from './pdf-library.js';
import { inboxAction } from './inbox.js';
import { answerInvitation } from './invitations.js';
import { coverageAction } from './coverage.js';
import { referralExceptionAction } from './referral-exceptions.js';
import { documentActions } from './document-actions.js';
import { formPackAction } from './form-packs.js';
import { documentMessageAction } from './document-messages.js';
import { documentIntakeAction } from './document-intake.js';
import { conversationAction } from './conversations.js';
import { expectedResultAction } from './expected-results.js';
import { filingCorrectionAction } from './filing-corrections.js';
import { filingResolutionAction } from './filing-resolution.js';
import { resultCommunication } from './result-communication.js';
import { careCaseAction } from './care-cases.js';
import { refillReviewAction } from './refill-review.js';
import {resultDial} from '../../frontdesk/result-dial.js';
import {visitScanAction} from './visit-scan.js';
import { careCatalogAction } from './care-catalog.js';
import { careDelegateAction, practiceWorkAction } from './practice-work.js';
import { practiceConfigAction } from './practice-config.js';
import { referralPackageAction } from './referral-packages.js';
import { clinicPilotAction } from './clinic-pilot.js';
import { careDraftAction } from './care-drafts.js';
import { workbenchAction } from './workbench.js';
import { workbenchLibraryAction } from './workbench-library.js';
import { workbenchConsultAction } from './workbench-consults.js';
import { workbenchDraftAction } from './workbench-drafts.js';
import { workbenchReconcileAction } from './workbench-reconcile.js';
import { encounterWorkAction } from './encounter-work.js';
import {researchAction} from './research.js';
import { nativeImport } from './native-import.js';
import { fhirFiling } from './fhir-filing.js';
import { licensedResearch } from './licensed-research.js';
import { learningClaims, partnerReceipt } from './learning-claims.js';
import { communityTemplates } from './community-templates.js';
import {learningPartnerAction} from './learning-partners.js';
import {researchNotebookAction} from './research-notebook.js';
import {researchWatchAction} from './research-watches.js';
import {guidanceDemandAction} from './guidance-demand.js';
import {protocolReviewAction} from './protocol-reviews.js';
import {coveragePaperworkAction} from './coverage-paperwork.js';
import {visitBookingAction} from './visit-booking.js';
import {promiseSweep} from './promise-sweep.js';
import {bookingRoutineAction} from './booking-routines.js';
import {researchFollowup} from './research-followup.js';
import { researchDeepAction } from './research-deep.js';
import { visitDocumentAction } from './visit-documents.js';
import {paperworkAction} from './paperwork-bundles.js';
import {morningChangesAction} from './morning-changes.js';
import {heldLabAction} from './held-lab.js';
import {AiAccessError} from '../../billing/access.js';
export function connectedWorkflowRoutes(app: Express) {
  app.post('/partners/cme/receipts',limiter(30,60000),async(req,res)=>{
    res.set('Cache-Control','no-store');
    try {res.json(await partnerReceipt(req.body));}
    catch(error){res.status(error instanceof WorkflowError?error.status:503).json({error:'The signed accreditor receipt could not be applied.'});}
  });
  const workflowLimit=limiter(config.CONNECTED_WORKFLOW_REQUESTS_PER_MINUTE,60000), autosaveLimit=limiter(config.CONNECTED_AUTOSAVE_REQUESTS_PER_MINUTE,60000),readLimit=limiter(config.CONNECTED_READ_REQUESTS_PER_MINUTE,60000);
  // Navigating several queues must not exhaust the allowance for an explicit
  // send or filing. Expensive extraction/rendering and clinical writes keep
  // the stricter budget. These buckets do not bypass global authenticated limits.
  app.post('/clinical/connected/:group/:action', authenticate, (req,res,next)=>{
    const action=String(req.params.action),group=String(req.params.group);
    const bucket=connectedRateBucket(group,action);
    const applyLimit = bucket==='autosave'?autosaveLimit:bucket==='read'?readLimit:workflowLimit;
    if (['postvisit','ohip','visit-accounts','continuity','emr-context','clinic-outcomes','documentation','evidence-impact','chart-course','programs','fhir-filing'].includes(group)) {
      const ohipRelease =
        group === 'ohip' && ['download', 'submitted', 'worksheet', 'audit-package', 'service-evidence', 'review-service', 'fee-impact', 'impact-evidence'].includes(action);
      const access =
        ohipRelease || (group==='postvisit'&&['approve','delivery-review'].includes(action)) || (group==='continuity'&&['packet-sources','packet-export','referral-check','result-checks','result-comparison','referral-documents','referral-report','referral-receive','referral-acknowledge'].includes(action)) ||
        (group==='visit-accounts'&&['audit','receipt-batch'].includes(action)) || group === 'emr-context' ||
        (group === 'fhir-filing' && action !== 'status') ||
        ['receipt-status', 'send', 'export', 'suggest', 'check-cards'].includes(action)
          ? requireClinicalAccess
          : requireRecordAccess;
      return access(req, res, err => err ? next(err) : applyLimit(req, res, next));
    }
    return applyLimit(req,res,next);
  }, async (req, res) => {
    res.set('Cache-Control','no-store');
    try {
      const group = String(req.params.group), action = String(req.params.action), body: unknown = req.body ?? {};
      if(group==='postvisit'){
        if(action==='delivery')return res.json(await contactHistory(req.actor,body));
        if(action==='delivery-review')return res.json(await reviewDelivery(req.actor,body));
        return res.json(await postvisitAction(req.actor,action,body));
      }
      if(group==='ohip')return res.json(await ohipAction(req.actor,action,body));
      if(group==='programs')return res.json(await programAction(req.actor,action,body));
      if(group==='evidence-impact'&&action==='read')return res.json(await evidenceImpact(req.actor,body));
      if(group==='documentation')return res.json(await documentationQuality(req.actor,action,body));
      if(group==='chart-course'&&action==='read')return res.json(await chartCourse(req.actor,body));
      if(group==='clinic-outcomes')return res.json(await clinicOutcomes(req.actor,action,body));
      if(group==='visit-accounts'&&action==='audit')return res.json(await auditRecovery(req.actor,body));
      if(group==='visit-accounts'&&action==='track')return res.json(await recoveryAction(req.actor,body));
      if(group==='visit-accounts'&&['tomorrow','check-cards'].includes(action))return res.json(await eligibilityBatch(req.actor,action,body));
      if(group==='visit-accounts')return res.json(action==='board'?await billingBoard(req.actor,body):await accountAction(req.actor,action,body));
      if(group==='continuity')return res.json(await continuity(req.actor,action,body));
      if(group==='emr-context')return res.json(await emrContext(req.actor,action,body));
      if(group==='held-lab')return res.json(await heldLabAction(req.actor,action,body));
      if(group==='research'&&action==='follow-up')return res.json(await researchFollowup(req.actor,body));
      if(group==='research-deep')return res.json(await researchDeepAction(req.actor,action,body));
      if(group==='visit-documents')return res.json(await visitDocumentAction(req.actor,action,body));
      if(group==='paperwork')return res.json(await paperworkAction(req.actor,action,body));
      if(group==='morning-list')return res.json(await morningChangesAction(req.actor,action,body));
      if(group==='research')return res.json(await researchAction(req.actor,action,body));
      if(group==='native-import')return res.json(await nativeImport(req.actor,action,body));
      if(group==='fhir-filing')return res.json(await fhirFiling(req.actor,action,body));
      if(group==='licensed-research')return res.json(await licensedResearch(req.actor,action,body));
      if(group==='credit-claims')return res.json(await learningClaims(req.actor,action,body));
      if(group==='community-templates')return res.json(await communityTemplates(req.actor,action,body));
      if(group==='learning-partner')return res.json(await learningPartnerAction(req.actor,action,body));
      if(group==='research-notebook')return res.json(await researchNotebookAction(req.actor,action,body));
      if(group==='research-watch')return res.json(await researchWatchAction(req.actor,action,body));
      if(group==='guidance-demand')return res.json(await guidanceDemandAction(req.actor,action,body));
      if(group==='protocol-reviews')return res.json(await protocolReviewAction(req.actor,action,body));
      if(group==='coverage-paperwork')return res.json(await coveragePaperworkAction(req.actor,action,body));
      if(group==='visit-booking')return res.json(await visitBookingAction(req.actor,action,body));
      if(group==='promise-sweep')return res.json(await promiseSweep(req.actor,action,body));
      if(group==='booking-routines')return res.json(await bookingRoutineAction(req.actor,action,body));
      if (group === 'encounter-work') return res.json(await encounterWorkAction(req.actor, action, body));
      if (group === 'workbench') return res.json(await workbenchAction(req.actor, action, body));
      if (group === 'workbench-drafts') return res.json(await workbenchDraftAction(req.actor, action, body));
      if (group === 'workbench-reconcile') return res.json(await workbenchReconcileAction(req.actor, action, body));
      if (group === 'workbench-library') return res.json(await workbenchLibraryAction(req.actor, action, body));
      if (group === 'workbench-consults') return res.json(await workbenchConsultAction(req.actor, action, body));
      if (group === 'care-drafts') return res.json(await careDraftAction(req.actor, action, body));
      if (group === 'practice-work') return res.json(await practiceWorkAction(req.actor, action, body));
      if (group === 'referral-packages') return res.json(await referralPackageAction(req.actor, action, body));
      if (group === 'clinic-pilot') return res.json(await clinicPilotAction(req.actor, action, body));
      if (group === 'practice-config') return res.json(await practiceConfigAction(req.actor, action, body));
      if (group === 'care-delegates') return res.json(await careDelegateAction(req.actor, action, body));
      if (group === 'result-communication') return res.json(await resultCommunication(req.actor, action, body));
      if (group === 'care-cases') return res.json(await careCaseAction(req.actor, action, body));
      if (group === 'refill-review') return res.json(await refillReviewAction(req.actor, action, body));
      if (group === 'result-dial') return res.json(await resultDial(req.actor,action,body));
      if (group === 'visit-scan') return res.json(await visitScanAction(req.actor,action,body));
      if (group === 'care-catalog') return res.json(await careCatalogAction(req.actor, action, body));
      if (group === 'conversations') return res.json(await conversationAction(req.actor, action, body));
      if (group === 'expected-results') return res.json(await expectedResultAction(req.actor, action, body));
      if (group === 'filing-corrections') return res.json(await filingCorrectionAction(req.actor, action, body));
      if (group === 'filing-resolution') return res.json(await filingResolutionAction(req.actor, action, body));
      if (group === 'document-messages') return res.json(await documentMessageAction(req.actor, action, body));
      if (group === 'document-intake') return res.json(await documentIntakeAction(req.actor, action, body));
      if (group === 'pdf') return res.json(await pdfAction(req.actor, action, body));
      if (group === 'pdf-library') return res.json(await pdfLibraryAction(req.actor, action, body));
      if (group === 'inbox') return res.json(await inboxAction(req.actor, action, body));
      if (group === 'invitations') return res.json(await answerInvitation(req.actor, action, body));
      if (group === 'coverage') return res.json(await coverageAction(req.actor, action, body));
      if (group === 'referral-exceptions') return res.json(await referralExceptionAction(req.actor, action, body));
      if (group === 'document-actions') return res.json(await documentActions(req.actor, action, body));
      if (group === 'form-packs') return res.json(await formPackAction(req.actor, action, body));
      if (group === 'medications') return res.json(await medicationAction(req.actor, action, body));
      if (group === 'results') return res.json(await resultAction(req.actor, action, body));
      if (group === 'intake') return res.json(await intakeAction(req.actor, action, body));
      if (group === 'chart' && action === 'ask') return res.json(await askChart(req.actor, body));
      if (group === 'chart' && action === 'source') {
        const input = parse(z.object({ patientId: id, source: selection }).strict(), body);
        if (input.source.length !== 1) throw new WorkflowError(400, 'Open one source at a time.');
        return res.json(await withActor(req.actor, async tx => ({ source: (await readSources(tx, req.actor, input.patientId, input.source))[0] })));
      }
      if (group === 'chart' && action === 'sources') {
        const input = parse(z.object({ patientId: id, query: z.string().trim().max(100).default('') }).strict(), body);
        return res.json(await sourceCatalog(req.actor, input.patientId, input.query));
      }
      throw new WorkflowError(400, 'Unknown clinical workflow.');
    } catch (error) {
      if (error instanceof WorkflowError || error instanceof RoutingRefusal) return res.status(error.status).json({ error: error.message });
      // The account, not the record, is why: the code lets the screen offer the plans.
      if (error instanceof AiAccessError) return res.status(error.status).json({ error: error.message, code: error.code });
      req.log.error('Connected clinical workflow could not be confirmed');
      return res.status(409).json({ error: 'Operation could not be confirmed. Reload the current record before changing it.' });
    }
  });
}
