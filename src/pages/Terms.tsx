import { Link } from 'react-router-dom';
import { ArrowLeft, FileText, Shield, Scale, AlertTriangle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

export default function Terms() {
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
            <h1 className="text-lg font-semibold text-foreground">Terms of Service</h1>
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
              <FileText className="w-5 h-5 text-primary" />
              Agreement to Terms
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>
              Welcome to docnotes.ai ("Company", "we", "our", "us"). These Terms of Service ("Terms") govern your access to and use of the docnotes.ai platform, including our website, mobile applications, and related services (collectively, the "Service").
            </p>
            <p>
              By accessing or using our Service, you agree to be bound by these Terms. If you disagree with any part of these Terms, you may not access the Service.
            </p>
            <p className="font-medium text-foreground">
              docnotes.ai is designed for licensed healthcare professionals. By using this Service, you represent and warrant that you are a licensed healthcare provider authorized to practice in your jurisdiction.
            </p>
          </CardContent>
        </Card>

        {/* HIPAA Compliance */}
        <Card className="border-primary/50">
          <CardHeader className="bg-primary/5">
            <CardTitle className="flex items-center gap-2 text-primary">
              <Shield className="w-5 h-5" />
              HIPAA Compliance Notice
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none pt-4">
            <p>
              docnotes.ai is committed to compliance with the Health Insurance Portability and Accountability Act of 1996 (HIPAA) and its implementing regulations. As a healthcare technology platform, we understand the critical importance of protecting patient health information.
            </p>
            <ul>
              <li><strong>Business Associate Agreement (BAA):</strong> Healthcare providers using docnotes.ai for patient data must execute a Business Associate Agreement with us.</li>
              <li><strong>Data Encryption:</strong> All Protected Health Information (PHI) is encrypted in transit and at rest using industry-standard encryption protocols.</li>
              <li><strong>Access Controls:</strong> We implement role-based access controls and audit logging for all PHI access.</li>
              <li><strong>Breach Notification:</strong> In the event of a security breach affecting PHI, we will notify affected parties in accordance with HIPAA requirements.</li>
            </ul>
            <p>
              You are responsible for using the Service in compliance with HIPAA and other applicable healthcare regulations in your jurisdiction.
            </p>
          </CardContent>
        </Card>

        {/* User Responsibilities */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Scale className="w-5 h-5 text-primary" />
              User Responsibilities
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>As a user of docnotes.ai, you agree to:</p>
            <ul>
              <li><strong>Maintain Credentials:</strong> Keep your login credentials confidential and not share your account with others.</li>
              <li><strong>Accurate Information:</strong> Provide accurate, current, and complete information during registration and in all clinical documentation.</li>
              <li><strong>Professional Use:</strong> Use the Service only for legitimate healthcare purposes within the scope of your professional license.</li>
              <li><strong>Patient Consent:</strong> Obtain appropriate patient consent before entering their information into the system.</li>
              <li><strong>Security:</strong> Report any suspected security breaches or unauthorized access immediately.</li>
              <li><strong>Compliance:</strong> Comply with all applicable laws, regulations, and professional standards in your use of the Service.</li>
            </ul>
            <p>
              You are solely responsible for the clinical decisions you make using information from the Service. docnotes.ai provides tools to assist healthcare professionals but does not replace professional medical judgment.
            </p>
          </CardContent>
        </Card>

        {/* Limitation of Liability */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-yellow-500" />
              Limitation of Liability
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p className="font-medium">
              THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED.
            </p>
            <p>
              To the maximum extent permitted by applicable law, docnotes.ai shall not be liable for:
            </p>
            <ul>
              <li>Any indirect, incidental, special, consequential, or punitive damages</li>
              <li>Loss of profits, data, use, goodwill, or other intangible losses</li>
              <li>Clinical outcomes resulting from use of the Service</li>
              <li>Errors or omissions in any content or information provided through the Service</li>
              <li>Unauthorized access to or alteration of your data</li>
            </ul>
            <p>
              <strong>Medical Disclaimer:</strong> docnotes.ai is a clinical workflow tool and does not provide medical advice. All clinical suggestions, drug information, and diagnostic tools are for informational purposes only. Healthcare providers must exercise independent clinical judgment in all patient care decisions.
            </p>
          </CardContent>
        </Card>

        {/* Termination */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <XCircle className="w-5 h-5 text-destructive" />
              Termination
            </CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm dark:prose-invert max-w-none">
            <p>
              We may terminate or suspend your account and access to the Service immediately, without prior notice or liability, for any reason, including but not limited to:
            </p>
            <ul>
              <li>Breach of these Terms</li>
              <li>Suspected fraudulent, abusive, or illegal activity</li>
              <li>Request by law enforcement or government agencies</li>
              <li>Discontinuation of the Service</li>
            </ul>
            <p>
              Upon termination, your right to use the Service will cease immediately. You may request export of your data in accordance with our data retention policies and applicable law.
            </p>
          </CardContent>
        </Card>

        <Separator />

        {/* Contact */}
        <div className="text-center text-sm text-muted-foreground space-y-2">
          <p>
            Questions about these Terms? Contact us at{' '}
            <a href="mailto:legal@docnotes.ai" className="text-primary hover:underline">
              legal@docnotes.ai
            </a>
          </p>
          <p>
            <Link to="/privacy" className="text-primary hover:underline">
              View Privacy Policy
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
