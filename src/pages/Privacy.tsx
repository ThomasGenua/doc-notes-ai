import { Link } from 'react-router-dom';
import { ArrowLeft, Eye, Database, Share2, Clock, UserCheck, Shield, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

export default function Privacy() {
  const lastUpdated = 'January 31, 2026';

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="border-b border-border bg-card/50 sticky top-0 z-10 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center gap-4">
          <Link to="/auth">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back
            </Button>
          </Link>
          <div>
            <h1 className="text-lg font-semibold text-foreground">Privacy Policy</h1>
            <p className="text-xs text-muted-foreground">Last updated: {lastUpdated}</p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
        {/* Introduction */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Eye className="w-5 h-5 text-primary" />
              Introduction
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>
              docnotes.ai ("we", "our", "us") is committed to protecting your privacy and the privacy of your patients. This Privacy Policy explains how we collect, use, disclose, and safeguard information when you use our healthcare platform.
            </p>
            <p>
              Please read this Privacy Policy carefully. By using docnotes.ai, you consent to the data practices described in this policy.
            </p>
          </CardContent>
        </Card>

        {/* Data Collection */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="w-5 h-5 text-primary" />
              Information We Collect
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <h4>Personal Information</h4>
            <p>We collect information you provide directly to us, including:</p>
            <ul>
              <li><strong>Account Information:</strong> Name, email address, professional credentials, license number, and practice information</li>
              <li><strong>Authentication Data:</strong> Password (encrypted), two-factor authentication tokens, and session information</li>
              <li><strong>Profile Information:</strong> Specialty, practice location, and preferences</li>
            </ul>

            <h4>Protected Health Information (PHI)</h4>
            <p>When you use docnotes.ai for patient care, you may enter:</p>
            <ul>
              <li>Patient demographics and contact information</li>
              <li>Medical history, diagnoses, and treatment plans</li>
              <li>Lab results, prescriptions, and clinical notes</li>
              <li>Appointment and billing information</li>
            </ul>

            <h4>Automatically Collected Information</h4>
            <ul>
              <li>Device and browser information</li>
              <li>IP address and location data</li>
              <li>Usage patterns and feature interactions</li>
              <li>Audit logs for security and compliance</li>
            </ul>
          </CardContent>
        </Card>

        {/* How We Use Data */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-primary" />
              How We Use Your Information
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>We use the information we collect to:</p>
            <ul>
              <li><strong>Provide Services:</strong> Operate, maintain, and improve our healthcare platform</li>
              <li><strong>Clinical Support:</strong> Enable patient management, documentation, and clinical decision support</li>
              <li><strong>Security:</strong> Protect against unauthorized access and ensure data integrity</li>
              <li><strong>Compliance:</strong> Meet legal, regulatory, and professional obligations</li>
              <li><strong>Communication:</strong> Send service updates, security alerts, and support responses</li>
              <li><strong>Analytics:</strong> Understand usage patterns to improve our services (using de-identified data only)</li>
            </ul>
            <p className="font-medium text-foreground">
              We do not sell personal information or PHI. We do not use PHI for marketing purposes.
            </p>
          </CardContent>
        </Card>

        {/* Data Sharing */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Share2 className="w-5 h-5 text-primary" />
              Information Sharing
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>We may share information in the following circumstances:</p>
            <ul>
              <li><strong>With Your Consent:</strong> When you explicitly authorize us to share information</li>
              <li><strong>Service Providers:</strong> With vendors who help operate our platform (under strict confidentiality agreements)</li>
              <li><strong>Legal Requirements:</strong> When required by law, court order, or government request</li>
              <li><strong>Business Transfers:</strong> In connection with a merger, acquisition, or sale of assets</li>
              <li><strong>Emergency Situations:</strong> To prevent imminent harm to individuals</li>
            </ul>
            <p>
              All third-party service providers who may access PHI are bound by Business Associate Agreements (BAAs) and are required to maintain confidentiality.
            </p>
          </CardContent>
        </Card>

        {/* Data Retention */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-primary" />
              Data Retention
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>
              We retain your information for as long as your account is active or as needed to provide services. Specific retention periods:
            </p>
            <ul>
              <li><strong>Account Data:</strong> Retained while your account is active, deleted upon request (subject to legal holds)</li>
              <li><strong>Medical Records:</strong> Retained according to applicable healthcare record retention laws (typically 7-10 years minimum)</li>
              <li><strong>Audit Logs:</strong> Retained for 6 years for HIPAA compliance</li>
              <li><strong>Backup Data:</strong> Retained for disaster recovery purposes with encryption</li>
            </ul>
            <p>
              When data is no longer needed, it is securely deleted or de-identified in accordance with industry standards.
            </p>
          </CardContent>
        </Card>

        {/* User Rights */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-primary" />
              Your Rights
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>You have the right to:</p>
            <ul>
              <li><strong>Access:</strong> Request a copy of your personal data</li>
              <li><strong>Correction:</strong> Update or correct inaccurate information</li>
              <li><strong>Deletion:</strong> Request deletion of your account and associated data (subject to legal retention requirements)</li>
              <li><strong>Export:</strong> Receive your data in a portable format</li>
              <li><strong>Restrict Processing:</strong> Limit how we use your data in certain circumstances</li>
              <li><strong>Object:</strong> Opt out of certain data processing activities</li>
            </ul>
            <p>
              To exercise these rights, contact us at{' '}
              <a href="mailto:privacy@docnotes.ai" className="text-primary hover:underline">
                privacy@docnotes.ai
              </a>
            </p>
          </CardContent>
        </Card>

        {/* HIPAA Privacy */}
        <Card className="border-primary/50">
          <CardHeader className="bg-primary/5">
            <CardTitle className="flex items-center gap-2 text-primary">
              <Shield className="w-5 h-5" />
              HIPAA Privacy Notice
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none pt-4">
            <p>
              As a healthcare technology platform, docnotes.ai operates in compliance with the HIPAA Privacy Rule. This includes:
            </p>
            <ul>
              <li>Minimum necessary access to PHI</li>
              <li>Role-based access controls</li>
              <li>Comprehensive audit logging</li>
              <li>Encryption of all PHI in transit and at rest</li>
              <li>Regular security assessments and penetration testing</li>
              <li>Employee training on privacy and security practices</li>
            </ul>
            <p>
              Healthcare providers using docnotes.ai remain responsible for their own HIPAA compliance obligations, including obtaining appropriate patient authorizations.
            </p>
          </CardContent>
        </Card>

        <Separator />

        {/* Contact */}
        <div className="text-center text-sm text-muted-foreground space-y-2">
          <p>
            Questions about privacy? Contact our Privacy Officer at{' '}
            <a href="mailto:privacy@docnotes.ai" className="text-primary hover:underline">
              privacy@docnotes.ai
            </a>
          </p>
          <p>
            <Link to="/terms" className="text-primary hover:underline">
              View Terms of Service
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
