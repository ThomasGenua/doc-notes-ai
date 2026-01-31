
# Authentication Enhancements Plan

## Overview
This plan adds the remaining authentication and account management features to create a complete, production-ready auth system.

## Priority 1: Legal Compliance Pages

### Terms of Service Page (`/terms`)
Create a dedicated page with placeholder legal content:
- Acceptance of terms
- User responsibilities
- HIPAA compliance notice
- Limitation of liability
- Termination clause

### Privacy Policy Page (`/privacy`)
Create a dedicated page with:
- Data collection practices
- How data is used
- Third-party sharing policies
- Data retention
- User rights (access, deletion)
- HIPAA privacy notice

**Files to create:**
- `src/pages/Terms.tsx`
- `src/pages/Privacy.tsx`
- Update `src/App.tsx` to add routes

---

## Priority 2: Account Management

### Email Change Feature
Add to Profile Settings:
- New email input field
- Verification email sent to new address
- Confirmation step before switching
- Uses `supabase.auth.updateUser({ email })`

### Account Deletion
Add "Danger Zone" section to Security Settings:
- Prominent delete account button
- Confirmation dialog with password verification
- Clear warning about data loss
- Cascading deletion of user data (profiles, patients, notes)
- Uses `supabase.auth.admin.deleteUser()` via edge function for secure deletion

**Files to modify:**
- `src/components/medical/ProfileSettingsView.tsx` (email change)
- `src/components/medical/SecuritySettingsView.tsx` (delete account)
- Create `supabase/functions/delete-account/index.ts`

---

## Priority 3: Enhanced Security Features

### Password Strength Indicator
Add real-time password strength meter:
- Visual progress bar (weak/fair/strong/very strong)
- Requirements checklist (length, uppercase, numbers, symbols)
- Color-coded feedback

**Component:** `src/components/auth/PasswordStrengthIndicator.tsx`

### Login History
Track and display authentication events:
- Login timestamp
- IP address (geo-located)
- Device/browser info
- Success/failure status
- Alert on suspicious activity

**Database:** Add `login_history` table
**Component:** Add section to Security Settings

---

## Priority 4: Passwordless Login (Magic Link)

### Magic Link Authentication
Add alternative login method:
- "Sign in with Email Link" button on auth page
- Uses `supabase.auth.signInWithOtp({ email })`
- No password required
- Single-use link expires after 1 hour

**Files to modify:**
- `src/pages/Auth.tsx` (add magic link option)
- `src/components/auth/MagicLinkButton.tsx` (new component)

---

## Technical Details

### Database Changes
```sql
-- Login history table for security auditing
CREATE TABLE public.login_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, -- 'login_success', 'login_failed', 'logout', 'password_reset'
  ip_address INET,
  user_agent TEXT,
  location TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- RLS: Users can only view their own login history
ALTER TABLE public.login_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can view own login history" ON public.login_history
  FOR SELECT USING (auth.uid() = user_id);
```

### Edge Function for Account Deletion
The delete-account function will:
1. Verify user's password
2. Delete related data (patients, appointments, notes, etc.)
3. Delete the profile record
4. Call admin API to delete auth user
5. Return confirmation

### Password Strength Algorithm
Scoring based on:
- Length (8+ chars = +1, 12+ = +2)
- Lowercase letters (+1)
- Uppercase letters (+1)
- Numbers (+1)
- Special characters (+1)
- No common patterns (+1)

Levels: 0-2 = Weak, 3-4 = Fair, 5-6 = Strong, 7+ = Very Strong

---

## Implementation Order

1. **Legal Pages** (30 min) - Critical for compliance
2. **Password Strength Indicator** (20 min) - Improves sign-up UX
3. **Email Change** (30 min) - Common user request
4. **Account Deletion** (45 min) - GDPR/CCPA compliance
5. **Magic Link Auth** (30 min) - Modern auth option
6. **Login History** (45 min) - Security enhancement

---

## Summary

This plan completes the authentication system with:
- Legal compliance (Terms/Privacy pages)
- Full account lifecycle (change email, delete account)
- Enhanced security (password strength, login history)
- Modern auth options (magic link)

Total estimated time: ~3.5 hours for full implementation
